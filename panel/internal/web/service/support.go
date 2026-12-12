package service

import (
	"errors"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

// Support chat: a customer writes in the Telegram bot, every admin channel sees
// it, and an admin's answer goes back to the customer. Everything lives in two
// small tables with hard caps, so a busy chat cannot grow memory or the database.

const (
	supportMaxText        = 1000
	supportMaxKeep        = 100              // messages kept per thread
	supportPerHour        = 30               // customer messages per hour
	supportClosedKeepDays = 30               // closed threads older than this are pruned
	supportMaxOpenThreads = 500              // beyond this a new customer must wait
	supportPruneEvery     = 10 * time.Minute // lazy pruning interval
)

var (
	ErrSupportEmpty    = errors.New("support: empty message")
	ErrSupportRate     = errors.New("support: too many messages")
	ErrSupportBusy     = errors.New("support: too many open conversations")
	ErrSupportNotFound = errors.New("support: conversation not found")
	ErrSupportIsClosed = errors.New("support: conversation is closed")
	supportLastPruneMu sync.Mutex
	supportLastPruneAt time.Time
)

type SupportService struct{}

func supportClean(text string) string {
	text = strings.TrimSpace(text)
	if utf8.RuneCountInString(text) > supportMaxText {
		text = string([]rune(text)[:supportMaxText])
	}
	return text
}

// Post stores a customer's message, opening a thread when none is open.
func (s *SupportService) Post(tgUserID int64, name, text string) (*model.SupportThread, error) {
	text = supportClean(text)
	if text == "" {
		return nil, ErrSupportEmpty
	}
	db := database.GetDB()
	now := time.Now().UnixMilli()

	var recent int64
	if err := db.Table("support_messages").
		Joins("JOIN support_threads t ON t.id = support_messages.thread_id").
		Where("t.tg_user_id = ? AND support_messages.from_admin = ? AND support_messages.created_at > ?", tgUserID, false, now-int64(time.Hour/time.Millisecond)).
		Count(&recent).Error; err != nil {
		return nil, err
	}
	if recent >= supportPerHour {
		return nil, ErrSupportRate
	}

	s.pruneLazily()

	var thread model.SupportThread
	err := db.Where("tg_user_id = ? AND status = ?", tgUserID, "open").Order("id DESC").First(&thread).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		var open int64
		if err := db.Model(&model.SupportThread{}).Where("status = ?", "open").Count(&open).Error; err != nil {
			return nil, err
		}
		if open >= supportMaxOpenThreads {
			return nil, ErrSupportBusy
		}
		thread = model.SupportThread{TgUserID: tgUserID, TgName: truncate(name, 120), Status: "open", CreatedAt: now, UpdatedAt: now}
		if err := db.Create(&thread).Error; err != nil {
			return nil, err
		}
	case err != nil:
		return nil, err
	}
	if err := s.add(&thread, false, text, now); err != nil {
		return nil, err
	}
	return &thread, nil
}

func truncate(v string, n int) string {
	if utf8.RuneCountInString(v) <= n {
		return v
	}
	return string([]rune(v)[:n])
}

func (s *SupportService) add(thread *model.SupportThread, fromAdmin bool, text string, now int64) error {
	db := database.GetDB()
	if err := db.Create(&model.SupportMessage{ThreadID: thread.Id, FromAdmin: fromAdmin, Text: text, CreatedAt: now}).Error; err != nil {
		return err
	}
	thread.UpdatedAt = now
	if err := db.Model(thread).Update("updated_at", now).Error; err != nil {
		return err
	}
	// Keep only the newest supportMaxKeep lines.
	return db.Exec(`DELETE FROM support_messages WHERE thread_id = ? AND id NOT IN
		(SELECT id FROM (SELECT id FROM support_messages WHERE thread_id = ? ORDER BY id DESC LIMIT ?) keep)`,
		thread.Id, thread.Id, supportMaxKeep).Error
}

// Reply records an admin's answer on an open thread.
func (s *SupportService) Reply(id int, text string) (*model.SupportThread, error) {
	text = supportClean(text)
	if text == "" {
		return nil, ErrSupportEmpty
	}
	thread, err := s.Get(id)
	if err != nil {
		return nil, err
	}
	if thread.Status != "open" {
		return nil, ErrSupportIsClosed
	}
	if err := s.add(thread, true, text, time.Now().UnixMilli()); err != nil {
		return nil, err
	}
	return thread, nil
}

func (s *SupportService) Get(id int) (*model.SupportThread, error) {
	var thread model.SupportThread
	if err := database.GetDB().First(&thread, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrSupportNotFound
		}
		return nil, err
	}
	return &thread, nil
}

// Close ends a conversation; the customer's next message opens a new one.
func (s *SupportService) Close(id int) (*model.SupportThread, error) {
	thread, err := s.Get(id)
	if err != nil {
		return nil, err
	}
	if thread.Status == "closed" {
		return thread, nil
	}
	thread.Status = "closed"
	thread.UpdatedAt = time.Now().UnixMilli()
	return thread, database.GetDB().Model(thread).Updates(map[string]any{"status": "closed", "updated_at": thread.UpdatedAt}).Error
}

// Delete removes a conversation and all of its lines.
func (s *SupportService) Delete(id int) error {
	db := database.GetDB()
	if _, err := s.Get(id); err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := tx.Where("thread_id = ?", id).Delete(&model.SupportMessage{}).Error; err != nil {
			return err
		}
		return tx.Delete(&model.SupportThread{}, id).Error
	})
}

// ListOpen returns the newest open conversations first.
func (s *SupportService) ListOpen(limit int) ([]model.SupportThread, error) {
	var out []model.SupportThread
	err := database.GetDB().Where("status = ?", "open").Order("updated_at DESC").Limit(limit).Find(&out).Error
	return out, err
}

// Messages returns the last n lines of a thread, oldest first.
func (s *SupportService) Messages(id, n int) ([]model.SupportMessage, error) {
	var out []model.SupportMessage
	if err := database.GetDB().Where("thread_id = ?", id).Order("id DESC").Limit(n).Find(&out).Error; err != nil {
		return nil, err
	}
	for i, j := 0, len(out)-1; i < j; i, j = i+1, j-1 {
		out[i], out[j] = out[j], out[i]
	}
	return out, nil
}

func (s *SupportService) pruneLazily() {
	supportLastPruneMu.Lock()
	due := time.Since(supportLastPruneAt) > supportPruneEvery
	if due {
		supportLastPruneAt = time.Now()
	}
	supportLastPruneMu.Unlock()
	if !due {
		return
	}
	cutoff := time.Now().Add(-supportClosedKeepDays * 24 * time.Hour).UnixMilli()
	db := database.GetDB()
	_ = db.Exec(`DELETE FROM support_messages WHERE thread_id IN (SELECT id FROM support_threads WHERE status = 'closed' AND updated_at < ?)`, cutoff).Error
	_ = db.Where("status = ? AND updated_at < ?", "closed", cutoff).Delete(&model.SupportThread{}).Error
}
