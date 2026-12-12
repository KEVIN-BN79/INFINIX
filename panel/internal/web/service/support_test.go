package service

import (
	"errors"
	"strings"
	"testing"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

func TestSupportChatLifecycle(t *testing.T) {
	setupBulkDB(t)
	svc := &SupportService{}

	if _, err := svc.Post(1, "ali", "   "); !errors.Is(err, ErrSupportEmpty) {
		t.Fatalf("blank message: %v", err)
	}
	thread, err := svc.Post(1, "ali", "hello")
	if err != nil {
		t.Fatal(err)
	}
	again, _ := svc.Post(1, "ali", "second")
	if again.Id != thread.Id {
		t.Fatalf("an open chat must be reused: %d vs %d", again.Id, thread.Id)
	}
	if _, err := svc.Post(2, "bob", "hi"); err != nil {
		t.Fatal(err)
	}
	if open, _ := svc.ListOpen(10); len(open) != 2 {
		t.Fatalf("open chats = %d, want 2", len(open))
	}

	if _, err := svc.Reply(thread.Id, "answer"); err != nil {
		t.Fatal(err)
	}
	lines, _ := svc.Messages(thread.Id, 10)
	if len(lines) != 3 || !lines[2].FromAdmin || lines[2].Text != "answer" {
		t.Fatalf("lines = %+v", lines)
	}

	if _, err := svc.Close(thread.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Reply(thread.Id, "late"); !errors.Is(err, ErrSupportIsClosed) {
		t.Fatalf("reply on a closed chat: %v", err)
	}
	fresh, _ := svc.Post(1, "ali", "back again")
	if fresh.Id == thread.Id {
		t.Fatal("a closed chat must not be reopened by the customer")
	}

	if err := svc.Delete(thread.Id); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.Get(thread.Id); !errors.Is(err, ErrSupportNotFound) {
		t.Fatalf("deleted chat still there: %v", err)
	}
	var left int64
	database.GetDB().Model(&model.SupportMessage{}).Where("thread_id = ?", thread.Id).Count(&left)
	if left != 0 {
		t.Fatalf("%d lines survive their deleted chat", left)
	}
}

// A flood cannot grow the database: text, lines per chat and messages per hour are all capped.
func TestSupportChatIsBounded(t *testing.T) {
	setupBulkDB(t)
	svc := &SupportService{}
	thread, err := svc.Post(7, "x", strings.Repeat("é", supportMaxText+500))
	if err != nil {
		t.Fatal(err)
	}
	lines, _ := svc.Messages(thread.Id, 10)
	if got := len([]rune(lines[0].Text)); got != supportMaxText {
		t.Fatalf("stored %d characters, want %d", got, supportMaxText)
	}
	var rateErr error
	for i := 0; i < supportPerHour+5 && rateErr == nil; i++ {
		_, rateErr = svc.Post(7, "x", "spam")
	}
	if !errors.Is(rateErr, ErrSupportRate) {
		t.Fatalf("no rate limit after %d messages: %v", supportPerHour, rateErr)
	}
	var stored int64
	database.GetDB().Model(&model.SupportMessage{}).Where("thread_id = ?", thread.Id).Count(&stored)
	if stored > supportMaxKeep {
		t.Fatalf("%d lines kept, cap is %d", stored, supportMaxKeep)
	}
}
