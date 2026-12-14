package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// runNginxFunctions runs one infinix.sh call with a stub nginx that prints conf for "nginx -T" and
// rejects a configuration containing the word INVALID.
func runNginxFunctions(t *testing.T, conf, call string) (string, error) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("menu regressions require a POSIX environment; run under Linux or WSL")
	}
	source, err := os.ReadFile("infinix.sh")
	if err != nil {
		t.Fatal(err)
	}
	script := `nginx() {
    case "$1" in
        -T) printf '# configuration file %s:\n' "$CONF"; cat "$CONF" ;;
        -t) ! grep -q INVALID "$CONF" ;;
    esac
}
nginx_reload() { echo reloaded; }
LOGI() { echo "$*"; }
LOGW() { echo "$*"; }
`
	for _, name := range []string{"nginx_panel_url", "nginx_follow"} {
		definition := menuBasePathFunction(string(source), name)
		if definition == "" {
			t.Fatalf("%s is missing from infinix.sh", name)
		}
		script += strings.ReplaceAll(definition, "/etc/infinix/nginx-backup", filepath.Join(filepath.Dir(conf), "backup"))
	}
	cmd := exec.CommandContext(t.Context(), "bash", "-c", script+call)
	cmd.Env = append(os.Environ(), "CONF="+conf)
	out, err := cmd.CombinedOutput()
	return strings.TrimSpace(string(out)), err
}

func writeNginxConf(t *testing.T, body string) string {
	t.Helper()
	conf := filepath.Join(t.TempDir(), "site.conf")
	if err := os.WriteFile(conf, []byte(body), 0o600); err != nil {
		t.Fatal(err)
	}
	return conf
}

func TestNginxPanelURL(t *testing.T) {
	const redirect = "server { listen 80; server_name panel.example.com; return 301 https://$host$request_uri; }\n"
	for _, tc := range []struct{ name, conf, want string }{
		{"https root", redirect + "server {\n listen 443 ssl http2; # public\n listen [::]:443 ssl;\n server_name panel.example.com;\n location / { proxy_pass http://127.0.0.1:2053; }\n}", "https://panel.example.com/secret/"},
		{"other port and path", "server { listen 8443 ssl; server_name a.example.com b.example.com; location /secret/ { proxy_set_header Host $host; proxy_pass https://localhost:2053; } location / { root /var/www; } }", "https://a.example.com:8443/secret/"},
		{"plain http", "server { server_name panel.example.com; location ^~ /secret/ { proxy_pass http://127.0.0.1:2053/secret/; } }", "http://panel.example.com/secret/"},
		{"stale path", "server { listen 443 ssl; server_name panel.example.com; location /old/ { proxy_pass http://127.0.0.1:2053; } }", ""},
		{"another service", "server { listen 443 ssl; server_name app.example.com; location / { proxy_pass http://127.0.0.1:20530; } }", ""},
		{"no real name", "server { listen 443 ssl; server_name _; location / { proxy_pass http://127.0.0.1:2053; } }", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := runNginxFunctions(t, writeNginxConf(t, tc.conf), "nginx_panel_url /secret/ 2053")
			if got != tc.want || (err == nil) != (tc.want != "") {
				t.Errorf("url = %q, err %v, want %q", got, err, tc.want)
			}
		})
	}
}

func TestNginxFollow(t *testing.T) {
	const before = `server {
    server_name panel.example.com;
    location /old/ {
        proxy_pass http://127.0.0.1:2053;
    }
    location = /old { return 301 /old/; }
    location /api/old/ { proxy_pass http://127.0.0.1:20530; }
    location /older/ { root /srv/old/; }
}
`
	const after = `server {
    server_name panel.example.com;
    location /new/ {
        proxy_pass https://127.0.0.1:3000;
    }
    location = /new { return 301 /new/; }
    location /api/old/ { proxy_pass http://127.0.0.1:20530; }
    location /older/ { root /srv/old/; }
}
`
	for _, tc := range []struct{ name, conf, want, call, output string }{
		{"moves path port and scheme", before, after, "nginx_follow 2053 /old/ http 3000 /new/ https", "reloaded"},
		{"restores a rejected configuration", before + "# INVALID\n", before + "# INVALID\n", "nginx_follow 2053 /old/ http 3000 /new/ https", "Could not update"},
		{"leaves other sites alone", "server { location /old/ { proxy_pass http://127.0.0.1:9000; } }\n", "server { location /old/ { proxy_pass http://127.0.0.1:9000; } }\n", "nginx_follow 2053 /old/ http 2053 /new/ http", ""},
		{"rejects a path that is not a plain path", before, before, "nginx_follow 2053 /old/ http 2053 '/a; }/' http", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			conf := writeNginxConf(t, tc.conf)
			out, err := runNginxFunctions(t, conf, tc.call)
			if err != nil || !strings.Contains(out, tc.output) {
				t.Errorf("err %v, output %q, want %q", err, out, tc.output)
			}
			got, err := os.ReadFile(conf)
			if err != nil {
				t.Fatal(err)
			}
			if string(got) != tc.want {
				t.Errorf("configuration:\n%s\nwant:\n%s", got, tc.want)
			}
		})
	}
}
