package service

import (
	"sync"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

// SupportEvent is what the admin channels and the customer's bot are told.
// Kind is "message" (customer wrote), "reply" (admin answered) or "closed".
type SupportEvent struct {
	Kind   string
	Thread model.SupportThread
	Text   string
}

var supportHooks struct {
	sync.RWMutex
	announcers map[string]func(SupportEvent)
	deliver    func(SupportEvent)
}

// RegisterSupportAnnouncer adds (or replaces, by name) an admin channel that hears of new customer messages.
func RegisterSupportAnnouncer(name string, fn func(SupportEvent)) {
	supportHooks.Lock()
	defer supportHooks.Unlock()
	if supportHooks.announcers == nil {
		supportHooks.announcers = map[string]func(SupportEvent){}
	}
	supportHooks.announcers[name] = fn
}

// SetSupportDeliverer sets who tells the customer about an admin's reply or a closed chat.
func SetSupportDeliverer(fn func(SupportEvent)) {
	supportHooks.Lock()
	supportHooks.deliver = fn
	supportHooks.Unlock()
}

func announceSupport(ev SupportEvent) {
	supportHooks.RLock()
	defer supportHooks.RUnlock()
	for _, fn := range supportHooks.announcers {
		go fn(ev)
	}
}

func deliverSupport(ev SupportEvent) {
	supportHooks.RLock()
	fn := supportHooks.deliver
	supportHooks.RUnlock()
	if fn != nil {
		go fn(ev)
	}
}

// Send is the customer's message: stored, then shown to every admin channel.
func (s *SupportService) Send(tgUserID int64, name, text string) (*model.SupportThread, error) {
	thread, err := s.Post(tgUserID, name, text)
	if err != nil {
		return nil, err
	}
	announceSupport(SupportEvent{Kind: "message", Thread: *thread, Text: supportClean(text)})
	return thread, nil
}

// Answer is an admin's reply: stored, then handed to the customer.
func (s *SupportService) Answer(id int, text string) (*model.SupportThread, error) {
	thread, err := s.Reply(id, text)
	if err != nil {
		return nil, err
	}
	deliverSupport(SupportEvent{Kind: "reply", Thread: *thread, Text: supportClean(text)})
	return thread, nil
}

// End closes a conversation and tells the customer.
func (s *SupportService) End(id int) (*model.SupportThread, error) {
	thread, err := s.Close(id)
	if err != nil {
		return nil, err
	}
	deliverSupport(SupportEvent{Kind: "closed", Thread: *thread})
	return thread, nil
}
