package tgbot

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	ta "github.com/mymmrac/telego/telegoapi"
)

// The admin's profile edit must reach Telegram as the three setters plus a real
// multipart upload: telego sends setMyProfilePhoto as JSON, which carries no file.
func TestSetProfileUploadsThePhotoAsMultipart(t *testing.T) {
	var mu sync.Mutex
	calls := map[string]string{}
	var photoField string
	var photoBytes []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
		mu.Lock()
		defer mu.Unlock()
		if method == "setMyProfilePhoto" {
			if err := r.ParseMultipartForm(1 << 20); err == nil {
				photoField = r.FormValue("photo")
				if f, _, err := r.FormFile("photo_file"); err == nil {
					photoBytes, _ = io.ReadAll(f)
				}
			}
		} else {
			body, _ := io.ReadAll(r.Body)
			calls[method] = string(body)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"ok":true,"result":true}`))
	}))
	t.Cleanup(srv.Close)
	swapTestBot(t, srv.URL)
	rememberUploadRoute(ta.DefaultFastHTTPCaller, srv.URL)
	t.Cleanup(func() { rememberUploadRoute(nil, "") })

	tb := &Tgbot{}
	jpeg := []byte("\xff\xd8\xff\xe0fake-jpeg")
	err := tb.SetProfile(BotProfile{Name: "Infinix Shop", Description: "Buy plans", ShortDescription: "Plans"}, jpeg)
	if err != nil {
		t.Fatal(err)
	}
	var name struct{ Name string }
	_ = json.Unmarshal([]byte(calls["setMyName"]), &name)
	if name.Name != "Infinix Shop" || !strings.Contains(calls["setMyDescription"], "Buy plans") || !strings.Contains(calls["setMyShortDescription"], "Plans") {
		t.Fatalf("setters sent %v", calls)
	}
	if photoField != `{"type":"static","photo":"attach://photo_file"}` || string(photoBytes) != string(jpeg) {
		t.Fatalf("photo upload = field %q, %d bytes", photoField, len(photoBytes))
	}

	calls = map[string]string{}
	if err := tb.SetProfile(BotProfile{Name: strings.Repeat("x", botNameMax+1)}, nil); err == nil || len(calls) != 0 {
		t.Fatalf("an over-long name was sent: err=%v calls=%v", err, calls)
	}
}
