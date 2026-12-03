// perfseed is deliberately separate from the production API executable.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"focuscalendar/internal/perftest"
	"os"
	"os/signal"
	"syscall"
	"time"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	explain := flag.Bool("explain", false, "EXPLAIN seeded report query shapes without modifying data")
	profile := flag.String("profile", "small", "small, medium, large, heavy")
	state := flag.String("state", "settled", "settled or unsettled")
	seed := flag.Int64("seed", 65, "deterministic distribution seed")
	asOf := flag.String("as-of", "2030-03-20T12:00:00Z", "fixed RFC3339 clock")
	flag.Parse()
	p, err := perftest.ProfileByName(*profile)
	if err != nil {
		return err
	}
	now, err := time.Parse(time.RFC3339, *asOf)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, 30*time.Minute)
	defer cancel()
	pool, err := perftest.Open(ctx, os.Getenv("PERF_ENV"), os.Getenv("PERF_DATABASE_URL"))
	if err != nil {
		return err
	}
	defer pool.Close()
	if *explain {
		plans, err := perftest.Explain(ctx, pool)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(plans)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = tx.Rollback(cleanup)
	}()
	started := time.Now()
	manifest, err := perftest.Seed(ctx, tx, perftest.Options{Profile: p, Seed: *seed, AsOf: now, State: *state})
	if err != nil {
		return err
	}
	if err = tx.Commit(ctx); err != nil {
		return err
	}
	if _, err = pool.Exec(ctx, "ANALYZE"); err != nil {
		return err
	}
	var bytes int64
	if err = pool.QueryRow(ctx, "SELECT pg_database_size(current_database())").Scan(&bytes); err != nil {
		return err
	}
	encoder := json.NewEncoder(os.Stdout)
	encoder.SetIndent("", "  ")
	return encoder.Encode(struct {
		perftest.Manifest
		SeedMS        int64 `json:"seedMs"`
		DatabaseBytes int64 `json:"databaseBytes"`
	}{manifest, time.Since(started).Milliseconds(), bytes})
}
