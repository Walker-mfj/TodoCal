// Package perftest contains opt-in, disposable performance fixtures. Production
// entrypoints must not import it.
package perftest

import (
	"errors"
	"net/url"
)

const DatabaseURL = "postgres://todocal_perf:perf_local_only@127.0.0.1:55439/todocal_perf_test?sslmode=disable"

// ValidateTarget runs before opening a connection, including before migrations.
// No libpq environment defaults, URL overrides, DNS hosts or service files.
func ValidateTarget(environment, raw string) error {
	u, err := url.Parse(raw)
	if err != nil || environment != "performance" || u.Scheme != "postgres" || u.User == nil {
		return errors.New("explicit performance environment and dedicated local URL required")
	}
	password, _ := u.User.Password()
	if u.Host != "127.0.0.1:55439" || u.User.Username() != "todocal_perf" || password != "perf_local_only" || u.Path != "/todocal_perf_test" || u.RawQuery != "sslmode=disable" || u.Fragment != "" {
		return errors.New("target is not the isolated performance database")
	}
	return nil
}

type Profile struct {
	Name            string `json:"name"`
	Accounts        int    `json:"accounts"`
	TasksPerAccount int    `json:"tasksPerAccount"`
}

func ProfileByName(name string) (Profile, error) {
	switch name {
	case "small":
		return Profile{name, 10, 100}, nil
	case "medium":
		return Profile{name, 100, 100}, nil
	case "large":
		return Profile{name, 1000, 100}, nil
	case "heavy":
		return Profile{name, 10, 10000}, nil
	default:
		return Profile{}, errors.New("profile must be small, medium, large or heavy")
	}
}
