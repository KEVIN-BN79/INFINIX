package tgbot

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"mime/multipart"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/mymmrac/telego"
	ta "github.com/mymmrac/telego/telegoapi"
)

// Telegram's own limits for the bot profile fields.
const (
	botNameMax             = 64
	botDescriptionMax      = 512
	botShortDescriptionMax = 120
	botPhotoMaxBytes       = 5 << 20
)

// BotProfile is what users see on the bot's Telegram profile.
type BotProfile struct {
	Name             string
	Description      string
	ShortDescription string
}

var ErrBotNotRunning = errors.New("telegram bot is not running")

// uploadVia keeps the caller and API server the bot was built with, so the photo
// upload telego cannot send goes out through the same proxy.
var uploadVia struct {
	sync.Mutex
	caller ta.Caller
	apiURL string
}

func rememberUploadRoute(caller ta.Caller, apiURL string) {
	if apiURL == "" {
		apiURL = "https://api.telegram.org"
	}
	uploadVia.Lock()
	uploadVia.caller, uploadVia.apiURL = caller, apiURL
	uploadVia.Unlock()
}

func (p BotProfile) validate() error {
	switch {
	case utf8.RuneCountInString(p.Name) > botNameMax:
		return fmt.Errorf("name is longer than %d characters", botNameMax)
	case utf8.RuneCountInString(p.Description) > botDescriptionMax:
		return fmt.Errorf("description is longer than %d characters", botDescriptionMax)
	case utf8.RuneCountInString(p.ShortDescription) > botShortDescriptionMax:
		return fmt.Errorf("short description is longer than %d characters", botShortDescriptionMax)
	}
	return nil
}

// Profile reads the bot's current name and descriptions from Telegram.
func (t *Tgbot) Profile() (BotProfile, error) {
	b := liveBot()
	if b == nil {
		return BotProfile{}, ErrBotNotRunning
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	name, err := b.GetMyName(ctx, &telego.GetMyNameParams{})
	if err != nil {
		return BotProfile{}, err
	}
	desc, err := b.GetMyDescription(ctx, &telego.GetMyDescriptionParams{})
	if err != nil {
		return BotProfile{}, err
	}
	short, err := b.GetMyShortDescription(ctx, &telego.GetMyShortDescriptionParams{})
	if err != nil {
		return BotProfile{}, err
	}
	return BotProfile{Name: name.Name, Description: desc.Description, ShortDescription: short.ShortDescription}, nil
}

// SetProfile updates the bot's name and descriptions, and its photo when photo is
// non-empty (Telegram takes a JPEG).
func (t *Tgbot) SetProfile(p BotProfile, photo []byte) error {
	if err := p.validate(); err != nil {
		return err
	}
	if len(photo) > botPhotoMaxBytes {
		return fmt.Errorf("photo is larger than %d MB", botPhotoMaxBytes>>20)
	}
	b := liveBot()
	if b == nil {
		return ErrBotNotRunning
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	if err := b.SetMyName(ctx, &telego.SetMyNameParams{Name: p.Name}); err != nil {
		return err
	}
	if err := b.SetMyDescription(ctx, &telego.SetMyDescriptionParams{Description: p.Description}); err != nil {
		return err
	}
	if err := b.SetMyShortDescription(ctx, &telego.SetMyShortDescriptionParams{ShortDescription: p.ShortDescription}); err != nil {
		return err
	}
	if len(photo) == 0 {
		return nil
	}
	return uploadProfilePhoto(ctx, b.Token(), photo)
}

func uploadProfilePhoto(ctx context.Context, token string, photo []byte) error {
	uploadVia.Lock()
	caller, apiURL := uploadVia.caller, uploadVia.apiURL
	uploadVia.Unlock()
	if caller == nil {
		return ErrBotNotRunning
	}
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	if err := mw.WriteField("photo", `{"type":"static","photo":"attach://photo_file"}`); err != nil {
		return err
	}
	part, err := mw.CreateFormFile("photo_file", "photo.jpg")
	if err != nil {
		return err
	}
	if _, err := part.Write(photo); err != nil {
		return err
	}
	if err := mw.Close(); err != nil {
		return err
	}
	resp, err := caller.Call(ctx, apiURL+"/bot"+token+"/setMyProfilePhoto", &ta.RequestData{
		ContentType: mw.FormDataContentType(),
		BodyRaw:     body.Bytes(),
	})
	if err != nil {
		return err
	}
	if !resp.Ok {
		msg := "setMyProfilePhoto failed"
		if resp.Error != nil {
			msg = resp.Description
		}
		return errors.New(msg)
	}
	return nil
}
