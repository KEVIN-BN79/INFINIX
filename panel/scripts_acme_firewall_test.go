package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// A VPS image with UFW enabled and only SSH allowed made every domain
// certificate fail: Let's Encrypt's HTTP-01 probe on port 80 was dropped.
func TestDomainCertIssueOpensActiveFirewallFirst(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("requires a POSIX shell")
	}
	bash, err := exec.LookPath("bash")
	if err != nil {
		t.Skip("requires bash")
	}
	for _, script := range []string{"install.sh", "infinix.sh"} {
		for _, tc := range []struct {
			name, ufwStatus, want string
		}{
			{name: "active ufw is opened before issuing", ufwStatus: "Status: active", want: "ufw allow 80/tcp\nacme --issue\n"},
			{name: "inactive ufw is left alone", ufwStatus: "Status: inactive", want: "acme --issue\n"},
		} {
			t.Run(script+"/"+tc.name, func(t *testing.T) {
				dir := t.TempDir()
				home := filepath.Join(dir, "home")
				writeFail2banFixture(t, dir, "home/.acme.sh/acme.sh", "#!/bin/bash\n[[ $1 == --issue ]] || exit 0\necho 'acme --issue' >> \"$TEST_DIR/calls\"\nexit 1\n")
				writeFail2banFixture(t, dir, "panel/infinix", "#!/bin/bash\nprintf 'port: 2053\\nwebBasePath: /p/\\n'\n")
				for _, f := range []string{"home/.acme.sh/acme.sh", "panel/infinix"} {
					if err := os.Chmod(filepath.Join(dir, f), 0o755); err != nil {
						t.Fatal(err)
					}
				}
				driver := `red= green= yellow= plain= release=debian NONINTERACTIVE=1 XUI_DOMAIN=panel.example.com
xui_folder="$TEST_DIR/panel"
LOGI() { :; }; LOGE() { :; }; LOGW() { :; }; LOGD() { :; }
systemctl() { :; }; rc-service() { :; }; apt-get() { :; }
iptables() { return 1; }
ufw() {
    if [[ $1 == status ]]; then echo "$TEST_UFW_STATUS"; else echo "ufw $*" >> "$TEST_DIR/calls"; fi
}
`
				for _, name := range []string{"is_domain", "acme_listen_flag", "prompt_or_default", "open_firewall_port", "ssl_cert_issue"} {
					if name == "prompt_or_default" && script == "infinix.sh" {
						continue
					}
					driver += scriptFunction(t, script, name)
				}
				cmd := exec.CommandContext(t.Context(), bash, "-c", driver+"printf 'panel.example.com\\n80\\nn\\n' | ssl_cert_issue")
				cmd.Env = append(os.Environ(), "HOME="+home, "TEST_DIR="+dir, "TEST_UFW_STATUS="+tc.ufwStatus, "PATH=/usr/bin:/bin")
				if out, err := cmd.CombinedOutput(); err == nil {
					t.Fatalf("ssl_cert_issue succeeded with a failing acme stub:\n%s", out)
				}
				if got := readScriptState(t, dir, "calls"); got != tc.want {
					t.Errorf("calls = %q, want %q", got, tc.want)
				}
			})
		}
	}
}
