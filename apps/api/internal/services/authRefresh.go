package services

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"time"

	"focuscalendar/internal/database"
	"focuscalendar/internal/repository"
	"github.com/jackc/pgx/v5"
)

// Refresh rotates credentials while retaining the family identity used for
// revocation. Consumed hashes remain available to detect replay of any ancestor.
func (s *Auth) Refresh(ctx context.Context, token string) (SessionResult, error) {
	denied := &Fault{Code: "unauthenticated", Message: "Please sign in"}
	tx, cleanup, err := database.Begin(ctx, s.Pool)
	if err != nil {
		return SessionResult{}, err
	}
	defer cleanup()
	hash := tokenHash(token)
	// Lock the family before the token. Concurrent refreshes serialize here.
	family, err := repository.LockRefreshFamily(ctx, tx, hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return SessionResult{}, denied
	}
	if err != nil {
		return SessionResult{}, err
	}
	now := s.Now()
	if family.Revoked != nil || !family.Expires.After(now) {
		return SessionResult{}, denied
	}
	id := family.ID
	out := SessionResult{User: family.User, BrowserID: family.BrowserID}
	consumed, response, err := repository.ReadRefreshToken(ctx, tx, hash)
	if err != nil {
		return SessionResult{}, err
	}
	// Brief bounded grace supports parallel tabs and retry after a lost response.
	// Never extend the grace of a consumed token.
	if consumed != nil && !consumed.Add(30*time.Second).After(now) {
		_, err = repository.RevokeSession(ctx, tx, now, id, family.User.ID)
		if err == nil {
			err = database.Commit(ctx, tx)
		}
		if err != nil {
			return SessionResult{}, err
		}
		return SessionResult{}, denied
	}
	// A retry returns the original random credentials. The response is encrypted
	// with a key derived from the presented secret (not its stored hash).
	retry := func() (SessionResult, error) {
		if len(response) == 0 {
			return SessionResult{}, denied
		}
		if err := readRefreshResponse(token, id, response, &out); err != nil {
			return SessionResult{}, err
		}
		return out, database.Commit(ctx, tx)
	}
	if consumed != nil {
		return retry()
	}
	// Do not rotate the successor while its predecessor's responses may still
	// be in flight. This window is fixed by the original consumption time;
	// retries do not extend either the window or the idle expiry.
	lastRotation, err := repository.LastRefreshRotation(ctx, tx, id)
	if err != nil {
		return SessionResult{}, err
	}
	if lastRotation != nil && lastRotation.Add(30*time.Second).After(now) && len(response) > 0 {
		return retry()
	}
	out.Refresh = randomToken(32)
	out.Token = randomToken(32)
	out.CSRF = tokenHash("csrf:" + out.Token)
	previousResponse, err := sealRefreshResponse(token, id, out)
	if err != nil {
		return SessionResult{}, err
	}
	currentResponse, err := sealRefreshResponse(out.Refresh, id, out)
	if err != nil {
		return SessionResult{}, err
	}
	// Retain consumed hashes for replay detection, but discard old retry payloads.
	err = repository.ClearExpiredRefreshResponses(ctx, tx, id, now.Add(-30*time.Second))
	if err == nil {
		err = repository.ConsumeRefreshToken(ctx, tx, hash, now, previousResponse)
	}
	if err == nil {
		err = repository.InsertRefreshSuccessor(ctx, tx, tokenHash(out.Refresh), id, currentResponse)
	}
	if err == nil {
		err = repository.RotateSession(ctx, tx, id, tokenHash(out.Token), tokenHash(out.CSRF), now.Add(time.Hour), now.Add(30*24*time.Hour))
	}
	if err == nil {
		err = database.Commit(ctx, tx)
	}
	return out, err
}

// Domain separation is essential: tokenHash(token) is stored in the database
// and must never be usable as the encryption key. Successors remain random, so
// possession of an ancestor alone cannot predict future valid refresh tokens.
func refreshResponseCipher(token string) (cipher.AEAD, error) {
	key := sha256.Sum256([]byte("todocal:refresh-response:v1:" + token))
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return nil, err
	}
	return cipher.NewGCMWithRandomNonce(block)
}
func sealRefreshResponse(token, family string, out SessionResult) ([]byte, error) {
	aead, err := refreshResponseCipher(token)
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal([2]string{out.Token, out.Refresh})
	if err != nil {
		return nil, err
	}
	return aead.Seal(nil, nil, body, []byte(family)), nil
}
func readRefreshResponse(token, family string, response []byte, out *SessionResult) error {
	aead, err := refreshResponseCipher(token)
	if err != nil {
		return err
	}
	body, err := aead.Open(nil, nil, response, []byte(family))
	if err != nil {
		return err
	}
	var credentials [2]string
	if err = json.Unmarshal(body, &credentials); err != nil {
		return err
	}
	out.Token, out.Refresh = credentials[0], credentials[1]
	out.CSRF = tokenHash("csrf:" + out.Token)
	return nil
}
