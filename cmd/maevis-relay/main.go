// Command maevis-relay is the relay between maevis devices and machines.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/artofrawr/maevis/relay"
)

var version = "dev"

func env(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
}

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "maevis-relay:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	cmd := "serve"
	if len(args) > 0 && args[0] != "" && args[0][0] != '-' {
		cmd, args = args[0], args[1:]
	}
	fs := flag.NewFlagSet(cmd, flag.ContinueOnError)
	data := fs.String("data", env("MAEVIS_RELAY_DATA", "."), "directory for relay.db (MAEVIS_RELAY_DATA)")
	addr := fs.String("addr", env("MAEVIS_RELAY_ADDR", ":7070"), "listen address (MAEVIS_RELAY_ADDR)")
	web := fs.String("web", env("MAEVIS_RELAY_WEB_DIR", ""), "built web client to serve (MAEVIS_RELAY_WEB_DIR)")
	if err := fs.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	db := filepath.Join(*data, "relay.db")
	switch cmd {
	case "version":
		fmt.Println(version)
		return nil
	case "token":
		if err := os.MkdirAll(*data, 0o700); err != nil {
			return err
		}
		t, err := relay.RotateOwnerToken(db)
		if err != nil {
			return err
		}
		fmt.Println(t)
		fmt.Fprintln(os.Stderr, "This replaces the previous owner token. Enrolled machines and paired devices keep working.")
		return nil
	case "reset-devices":
		if _, err := os.Stat(db); err != nil {
			return err
		}
		if err := relay.ResetDevices(db); err != nil {
			return err
		}
		fmt.Fprintln(os.Stderr, "Every device was removed. Restart the relay, then run `maevis relay setup --reset` on each machine.")
		return nil
	case "serve":
	default:
		return fmt.Errorf("unknown command %q (serve, token, reset-devices, version)", cmd)
	}

	if err := os.MkdirAll(*data, 0o700); err != nil {
		return err
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	s, token, err := relay.New(relay.Config{DB: db, OwnerToken: os.Getenv("MAEVIS_RELAY_OWNER_TOKEN"), WebDir: *web, Version: version, Log: log})
	if err != nil {
		return err
	}
	defer s.Close()
	if token != "" && os.Getenv("MAEVIS_RELAY_OWNER_TOKEN") == "" {
		fmt.Fprintf(os.Stderr, "\nOwner token (shown once; `maevis-relay token` makes a new one):\n\n  %s\n\n", token)
	}
	if t := os.Getenv("MAEVIS_RELAY_OWNER_TOKEN"); t != "" && len(t) < 32 {
		log.Warn("MAEVIS_RELAY_OWNER_TOKEN is short enough to guess; use at least 32 random characters")
	}
	srv := &http.Server{Addr: *addr, Handler: s.Handler(), ReadHeaderTimeout: 10 * time.Second,
		// Neither applies to a WebSocket once it is open.
		ReadTimeout: 30 * time.Second, IdleTimeout: 2 * time.Minute, MaxHeaderBytes: 32 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	errs := make(chan error, 1)
	go func() { errs <- srv.ListenAndServe() }()
	log.Info("relay listening", "addr", *addr, "version", version)
	select {
	case err := <-errs:
		return err
	case <-ctx.Done():
	}
	shut, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return srv.Shutdown(shut)
}
