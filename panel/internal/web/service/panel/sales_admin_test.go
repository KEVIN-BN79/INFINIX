package panel

import (
	"path/filepath"
	"testing"
	"time"

	"github.com/xlzd/gotp"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/dbtest"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/util/crypto"
)

func seedAdminAndSales(t *testing.T) (*UserService, string) {
	t.Helper()
	dbtest.InitDB(t, filepath.Join(t.TempDir(), "infinix.db"))
	database.GetDB().Where("1 = 1").Delete(&model.User{})
	hash, _ := crypto.HashPasswordAsBcrypt("main-pass-1")
	if err := database.GetDB().Create(&model.User{Username: "boss", Password: hash, Role: model.UserRoleAdmin}).Error; err != nil {
		t.Fatal(err)
	}
	svc := &UserService{}
	_, secret, err := svc.AddSalesAdmin("seller", "seller-pass-1")
	if err != nil {
		t.Fatal(err)
	}
	return svc, secret
}

func TestSalesAdminIsNeverTheMainAdmin(t *testing.T) {
	svc, _ := seedAdminAndSales(t)
	first, err := svc.GetFirstUser()
	if err != nil || first.Username != "boss" {
		t.Fatalf("first user = %+v, %v; a sales admin must not be it", first, err)
	}
	if _, _, err := svc.AddSalesAdmin("boss", "seller-pass-1"); err == nil {
		t.Fatal("a sales admin took the main admin's username")
	}
	if _, _, err := svc.AddSalesAdmin("short", "1234567"); err == nil {
		t.Fatal("a short password was accepted")
	}
}

// With two-factor on, the main admin's code and a sales admin's code are not interchangeable.
func TestTwoSecretsTwoLogins(t *testing.T) {
	svc, salesSecret := seedAdminAndSales(t)
	mainSecret := gotp.RandomSecret(16)
	if err := svc.settingService.SetTwoFactorToken(mainSecret); err != nil {
		t.Fatal(err)
	}
	if err := svc.settingService.SetTwoFactorEnable(true); err != nil {
		t.Fatal(err)
	}
	code := func(secret string) string { return gotp.NewDefaultTOTP(secret).AtTime(time.Now()) }

	if _, err := svc.CheckUser("boss", "main-pass-1", code(mainSecret)); err != nil {
		t.Fatalf("main admin with own code: %v", err)
	}
	if _, err := svc.CheckUser("seller", "seller-pass-1", code(salesSecret)); err != nil {
		t.Fatalf("sales admin with own code: %v", err)
	}
	if _, err := svc.CheckUser("seller", "seller-pass-1", code(mainSecret)); err == nil {
		t.Fatal("a sales admin logged in with the main admin's code")
	}
	if _, err := svc.CheckUser("boss", "main-pass-1", code(salesSecret)); err == nil {
		t.Fatal("the main admin logged in with the sales admin's code")
	}
	if _, err := svc.CheckUser("seller", "seller-pass-1", ""); err == nil {
		t.Fatal("2FA was skipped")
	}
}

func TestSalesAdminManagement(t *testing.T) {
	svc, oldSecret := seedAdminAndSales(t)
	list, _ := svc.ListSalesAdmins()
	if len(list) != 1 || !list[0].HasSecret {
		t.Fatalf("list = %+v", list)
	}
	newSecret, err := svc.ResetSalesAdminTwoFactor(list[0].Id)
	if err != nil || newSecret == oldSecret {
		t.Fatalf("reset: %v, same secret = %v", err, newSecret == oldSecret)
	}
	if err := svc.SetSalesAdminPassword(list[0].Id, "another-pass-2"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CheckUser("seller", "seller-pass-1", ""); err == nil {
		t.Fatal("old password still works")
	}
	// The main admin's row can never be managed through the sales-admin calls.
	var boss model.User
	database.GetDB().Where("username = ?", "boss").First(&boss)
	if err := svc.DeleteSalesAdmin(boss.Id); err == nil {
		t.Fatal("main admin was deletable as a sales admin")
	}
	if err := svc.DeleteSalesAdmin(list[0].Id); err != nil {
		t.Fatal(err)
	}
}
