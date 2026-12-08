package services

import (
	"encoding/hex"
	"testing"
)

func TestRefreshRetryResponseRequiresSecretAndFamily(t *testing.T) {
	secret := randomToken(32)
	original := SessionResult{Token: randomToken(32), Refresh: randomToken(32)}
	encrypted, err := sealRefreshResponse(secret, "family-one", original)
	if err != nil {
		t.Fatal(err)
	}
	var restored SessionResult
	if err := readRefreshResponse(secret, "family-one", encrypted, &restored); err != nil {
		t.Fatal(err)
	}
	if restored.Token != original.Token || restored.Refresh != original.Refresh {
		t.Fatal("retry credentials changed")
	}
	// A database leak includes the verifier hash but cannot decrypt credentials.
	if err := readRefreshResponse(tokenHash(secret), "family-one", encrypted, &restored); err == nil {
		t.Fatal("stored hash decrypted response")
	}
	if err := readRefreshResponse(secret, "family-two", encrypted, &restored); err == nil {
		t.Fatal("response accepted for another family")
	}
	encrypted[len(encrypted)-1] ^= 1
	if err := readRefreshResponse(secret, "family-one", encrypted, &restored); err == nil {
		t.Fatal("tampered response accepted")
	}
}

func TestReadLegacyRefreshResponse(t *testing.T) {
	// Persisted v1 format: 12-byte nonce, ciphertext and tag. The family is authenticated.
	response, err := hex.DecodeString("000102030405060708090a0b0dab816a9fa2a00edc3aa8e7da09d3558ba8489fe5f051bf32c0b6c7de235b85bb6228f8a352a3dfc054046e")
	if err != nil {
		t.Fatal(err)
	}
	var session SessionResult
	if err := readRefreshResponse("old-secret", "old-family", response, &session); err != nil {
		t.Fatal(err)
	}
	if session.Token != "old-access" || session.Refresh != "old-refresh" || session.CSRF != tokenHash("csrf:old-access") {
		t.Fatal("legacy credentials changed")
	}
	if err := readRefreshResponse("old-secret", "other-family", response, &session); err == nil {
		t.Fatal("legacy response accepted for another family")
	}
	for _, end := range []int{0, 11, 12, len(response) - 1} {
		if err := readRefreshResponse("old-secret", "old-family", response[:end], &session); err == nil {
			t.Errorf("truncated response of %d bytes accepted", end)
		}
	}
}
