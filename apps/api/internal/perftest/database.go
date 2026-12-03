package perftest

import (
	"context"
	"errors"
	"focuscalendar/internal/database"
	"focuscalendar/internal/diagnostics"
	"github.com/jackc/pgx/v5/pgxpool"
)

const Marker = "todocal-disposable-performance-v1"

func Open(ctx context.Context, environment, raw string) (*pgxpool.Pool, error) {
	if err := ValidateTarget(environment, raw); err != nil {
		return nil, err
	}
	cfg, err := pgxpool.ParseConfig(raw)
	if err != nil {
		return nil, errors.New("invalid performance connection")
	}
	cfg.MaxConns = 4
	cfg.MinConns = 0
	cfg.ConnConfig.RuntimeParams = map[string]string{"application_name": "todocal-perf", "search_path": "public", "timezone": "UTC"}
	cfg.ConnConfig.Fallbacks = nil
	cfg.ConnConfig.Tracer = diagnostics.PGTracer{}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, err
	}
	var marker string
	err = pool.QueryRow(ctx, `SELECT coalesce(shobj_description(oid,'pg_database'),'') FROM pg_database WHERE datname=current_database()`).Scan(&marker)
	if err != nil || marker != Marker {
		pool.Close()
		return nil, errors.New("missing disposable performance DB marker; initialize with tests/performance/compose.yaml")
	}
	if err = database.Migrate(ctx, pool); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}
