package openvpn

import (
	"os"
	"path/filepath"
	"testing"
)

// A second server given the stored PKI must end up with the first server's CA.
func TestPKIFollowsTheStoredCopy(t *testing.T) {
	var store map[string]string
	PKILoad = func() map[string]string { return store }
	PKISave = func(m map[string]string) { store = m }
	t.Cleanup(func() { PKILoad, PKISave = nil, nil })

	a := t.TempDir()
	if err := EnsurePKI(a); err != nil {
		t.Fatal(err)
	}
	want, _ := os.ReadFile(filepath.Join(a, "ca.crt"))
	if string(want) != store["ca.crt"] {
		t.Fatal("the CA was not mirrored")
	}
	b := t.TempDir()
	if err := EnsurePKI(b); err != nil {
		t.Fatal(err)
	}
	got, _ := os.ReadFile(filepath.Join(b, "ca.crt"))
	if string(got) != string(want) {
		t.Fatal("the new server did not take the stored CA")
	}
}
