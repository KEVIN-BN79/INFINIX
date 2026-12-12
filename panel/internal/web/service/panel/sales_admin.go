package panel

import (
	"crypto/rand"
	"encoding/base32"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"gorm.io/gorm"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/util/crypto"
)

// A sales admin reaches only the plans and orders pages. Its login is checked
// against its own password and, when two-factor is on, its own TOTP secret.

const (
	maxSalesAdmins    = 20
	minSalesPassword  = 8
	maxSalesPassword  = 128
	otpIssuer         = "Infinix"
	otpSecretByteSize = 20
)

// SalesAdmin is the part of a sales admin's row the panel shows.
type SalesAdmin struct {
	Id        int    `json:"id"`
	Username  string `json:"username"`
	HasSecret bool   `json:"hasSecret"`
}

func (s *UserService) ListSalesAdmins() ([]SalesAdmin, error) {
	var users []model.User
	if err := database.GetDB().Where("role = ?", model.UserRoleSales).Order("id").Find(&users).Error; err != nil {
		return nil, err
	}
	out := make([]SalesAdmin, 0, len(users))
	for _, u := range users {
		out = append(out, SalesAdmin{Id: u.Id, Username: u.Username, HasSecret: u.TwoFactorToken != ""})
	}
	return out, nil
}

func validSalesCredentials(username, password string) error {
	username = strings.TrimSpace(username)
	switch {
	case username == "" || len(username) > MaxUsernameLength:
		return errors.New("username must be 1-256 characters")
	case len(password) < minSalesPassword || len(password) > maxSalesPassword:
		return fmt.Errorf("password must be %d-%d characters", minSalesPassword, maxSalesPassword)
	}
	return nil
}

// AddSalesAdmin creates a sales admin and returns it with a fresh 2FA secret.
func (s *UserService) AddSalesAdmin(username, password string) (*SalesAdmin, string, error) {
	username = strings.TrimSpace(username)
	if err := validSalesCredentials(username, password); err != nil {
		return nil, "", err
	}
	db := database.GetDB()
	var existing int64
	if err := db.Model(model.User{}).Where("username = ?", username).Count(&existing).Error; err != nil {
		return nil, "", err
	}
	if existing > 0 {
		return nil, "", errors.New("username is already used")
	}
	var count int64
	if err := db.Model(model.User{}).Where("role = ?", model.UserRoleSales).Count(&count).Error; err != nil {
		return nil, "", err
	}
	if count >= maxSalesAdmins {
		return nil, "", errors.New("too many sales admins")
	}
	hash, err := crypto.HashPasswordAsBcrypt(password)
	if err != nil {
		return nil, "", err
	}
	secret, err := newTOTPSecret()
	if err != nil {
		return nil, "", err
	}
	user := model.User{Username: username, Password: hash, Role: model.UserRoleSales, TwoFactorToken: secret}
	if err := db.Create(&user).Error; err != nil {
		return nil, "", err
	}
	return &SalesAdmin{Id: user.Id, Username: user.Username, HasSecret: true}, secret, nil
}

func (s *UserService) salesAdmin(id int) (*model.User, error) {
	user := &model.User{}
	err := database.GetDB().Where("id = ? AND role = ?", id, model.UserRoleSales).First(user).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errors.New("sales admin not found")
	}
	return user, err
}

func (s *UserService) DeleteSalesAdmin(id int) error {
	if _, err := s.salesAdmin(id); err != nil {
		return err
	}
	return database.GetDB().Delete(&model.User{}, id).Error
}

// SetSalesAdminPassword replaces the password and signs the admin out everywhere.
func (s *UserService) SetSalesAdminPassword(id int, password string) error {
	user, err := s.salesAdmin(id)
	if err != nil {
		return err
	}
	if err := validSalesCredentials(user.Username, password); err != nil {
		return err
	}
	hash, err := crypto.HashPasswordAsBcrypt(password)
	if err != nil {
		return err
	}
	return database.GetDB().Model(user).Updates(map[string]any{
		"password": hash, "login_epoch": gorm.Expr("login_epoch + 1"),
	}).Error
}

// ResetSalesAdminTwoFactor gives the admin a new secret (the old app stops working) and signs them out.
func (s *UserService) ResetSalesAdminTwoFactor(id int) (string, error) {
	user, err := s.salesAdmin(id)
	if err != nil {
		return "", err
	}
	secret, err := newTOTPSecret()
	if err != nil {
		return "", err
	}
	return secret, database.GetDB().Model(user).Updates(map[string]any{
		"two_factor_token": secret, "login_epoch": gorm.Expr("login_epoch + 1"),
	}).Error
}

// SalesAdminOTPURL is the otpauth link an authenticator app scans.
func SalesAdminOTPURL(username, secret string) string {
	return "otpauth://totp/" + url.PathEscape(otpIssuer+":"+username) + "?secret=" + secret + "&issuer=" + otpIssuer
}

func newTOTPSecret() (string, error) {
	buf := make([]byte, otpSecretByteSize)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(buf), nil
}
