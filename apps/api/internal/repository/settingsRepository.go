package repository

import (
	"context"

	"focuscalendar/internal/models"

	"github.com/jackc/pgx/v5/pgconn"
)

func ReadSettings(ctx context.Context, db DBTX, userID string, out *models.Settings) error {
	return db.QueryRow(ctx, `SELECT timezone,appearance,focus_minutes,short_break_minutes,long_break_minutes,sound,timer_sound,sound_volume,auto_hide_recurring,revision FROM settings WHERE user_id=$1`, userID).Scan(&out.Timezone, &out.Appearance, &out.FocusMinutes, &out.ShortBreakMinutes, &out.LongBreakMinutes, &out.Sound, &out.TimerSound, &out.SoundVolume, &out.AutoHideRecurring, &out.Revision)
}

func UpdateSettings(ctx context.Context, db DBTX, userID string, zone string, appearance string, focusMinutes int, shortBreakMinutes int, longBreakMinutes int, sound bool, timerSound string, soundVolume int, autoHideRecurring bool) (pgconn.CommandTag, error) {
	return db.Exec(ctx, `UPDATE settings SET timezone=$2,appearance=$3,focus_minutes=$4,short_break_minutes=$5,long_break_minutes=$6,sound=$7,timer_sound=$8,sound_volume=$9,auto_hide_recurring=$10,revision=revision+1 WHERE user_id=$1`, userID, zone, appearance, focusMinutes, shortBreakMinutes, longBreakMinutes, sound, timerSound, soundVolume, autoHideRecurring)
}

// TimezoneSupported checks the database's own tzdata without evaluating an
// unsupported AT TIME ZONE expression (which would abort the transaction).
func TimezoneSupported(ctx context.Context, db DBTX, zone string, supported *bool) error {
	return db.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name=$1)`, zone).Scan(supported)
}

func AccountTimezone(ctx context.Context, db DBTX, user string) (string, error) {
	var zone string
	err := db.QueryRow(ctx, `SELECT timezone FROM settings WHERE user_id=$1`, user).Scan(&zone)
	return zone, err
}
