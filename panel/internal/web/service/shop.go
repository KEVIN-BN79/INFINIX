package service

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/util/common"
)

const shopConfigKey = "shopConfig"

// shopMaxPending caps one Telegram user's undecided orders, so a spammer
// cannot bury the admins in receipts.
const shopMaxPending = 3

var (
	ErrShopUnavailable    = errors.New("this plan or payment method is not available")
	ErrShopTooManyPending = errors.New("too many orders are waiting for approval")
	ErrShopOrderDecided   = errors.New("this order was already approved or rejected")
)

// ShopConfig is where customers send money; the admin edits it in the panel.
type ShopConfig struct {
	Enabled     bool   `json:"enabled" example:"true"`
	CardNumber  string `json:"cardNumber" example:"6037-9911-2233-4455"`
	CardHolder  string `json:"cardHolder" example:"Ali Rezaei"`
	UsdtAddress string `json:"usdtAddress" example:"TQ7x9wJ3ExampleAddressTRC20xxxxxx"`
	UsdtNetwork string `json:"usdtNetwork" example:"TRC20"`
}

// ShopService sells ShopPlans through the Telegram bot: orders wait for an
// admin, and approval creates the client the plan describes.
type ShopService struct {
	settingService SettingService
	clientService  ClientService
	inboundService InboundService
}

func (s *ShopService) GetConfig() (ShopConfig, error) {
	var c ShopConfig
	raw, err := s.settingService.getString(shopConfigKey)
	if err != nil {
		return c, err
	}
	err = json.Unmarshal([]byte(raw), &c)
	return c, err
}

func (s *ShopService) SetConfig(c ShopConfig) error {
	c.CardNumber = strings.TrimSpace(c.CardNumber)
	c.CardHolder = strings.TrimSpace(c.CardHolder)
	c.UsdtAddress = strings.TrimSpace(c.UsdtAddress)
	c.UsdtNetwork = strings.TrimSpace(c.UsdtNetwork)
	raw, err := json.Marshal(c)
	if err != nil {
		return err
	}
	return s.settingService.setString(shopConfigKey, string(raw))
}

// SetEnabled opens or closes sales without touching the payment details, so a sales
// admin can use it.
func (s *ShopService) SetEnabled(on bool) error { return s.setEnabled(on, true) }

// setEnabled flips the sales switch. tellCustomers sends past buyers a "sales are open"
// notice when it opens; the migration restore has its own notice and passes false.
func (s *ShopService) setEnabled(on, tellCustomers bool) error {
	cfg, err := s.GetConfig()
	if err != nil {
		return err
	}
	changed := cfg.Enabled != on
	cfg.Enabled = on
	if err := s.SetConfig(cfg); err != nil {
		return err
	}
	if changed {
		announceShopState(on)
		if on && tellCustomers {
			// Busy means a broadcast is already running; the customers hear from that one.
			_, _ = (&MigrationService{}).broadcast(MigrationReopened, "")
		}
	}
	return nil
}

func (s *ShopService) ListPlans(enabledOnly bool) ([]model.ShopPlan, error) {
	var plans []model.ShopPlan
	q := database.GetDB().Order("sort_order asc, id asc")
	if enabledOnly {
		q = q.Where("enabled = ?", true)
	}
	return plans, q.Find(&plans).Error
}

func (s *ShopService) GetPlan(id int) (*model.ShopPlan, error) {
	var plan model.ShopPlan
	if err := database.GetDB().First(&plan, id).Error; err != nil {
		return nil, err
	}
	return &plan, nil
}

// SavePlan creates the plan when its Id is 0, else replaces the stored one.
func (s *ShopService) SavePlan(plan *model.ShopPlan) (*model.ShopPlan, error) {
	plan.Name = strings.TrimSpace(plan.Name)
	switch {
	case plan.Name == "" || len(plan.Name) > 64:
		return nil, common.NewError("plan name must be 1-64 characters")
	case plan.Kind != "v2ray" && plan.Kind != "openvpn" && plan.Kind != "l2tp" && plan.Kind != "all":
		return nil, common.NewError("invalid plan kind:", plan.Kind)
	case plan.TotalGB < 0 || plan.Days < 0 || plan.LimitIP < 0 || plan.PriceToman < 0 || plan.PriceUSDT < 0:
		return nil, common.NewError("plan numbers cannot be negative")
	case planUsesInbounds(plan.Kind) && len(plan.InboundIds) == 0:
		return nil, common.NewError("a V2Ray plan needs at least one inbound")
	}
	if !planUsesInbounds(plan.Kind) {
		plan.InboundIds = nil
	}
	if plan.Id != 0 {
		if _, err := s.GetPlan(plan.Id); err != nil {
			return nil, err
		}
	}
	return plan, database.GetDB().Save(plan).Error
}

func (s *ShopService) DeletePlan(id int) error {
	res := database.GetDB().Delete(&model.ShopPlan{}, id)
	if res.Error == nil && res.RowsAffected == 0 {
		return common.NewError("plan not found")
	}
	return res.Error
}

func planUsesInbounds(kind string) bool { return kind == "v2ray" || kind == "all" }

// PlanPrice is what the customer must send for a plan by one method.
func PlanPrice(plan *model.ShopPlan, method string) string {
	if method == "usdt" {
		return strconv.FormatFloat(plan.PriceUSDT, 'f', -1, 64) + " USDT"
	}
	return strconv.FormatInt(plan.PriceToman, 10) + " Toman"
}

// PaymentMethods lists the methods the admin has filled in.
func (c ShopConfig) PaymentMethods() []string {
	var methods []string
	if c.CardNumber != "" {
		methods = append(methods, "card")
	}
	if c.UsdtAddress != "" {
		methods = append(methods, "usdt")
	}
	return methods
}

func (s *ShopService) CreateOrder(tgUserID int64, tgName string, planID int, method, receipt, receiptKind string) (*model.ShopOrder, error) {
	cfg, err := s.GetConfig()
	if err != nil {
		return nil, err
	}
	plan, err := s.GetPlan(planID)
	if err != nil || !plan.Enabled || !cfg.Enabled || !slices.Contains(cfg.PaymentMethods(), method) {
		return nil, ErrShopUnavailable
	}
	var pending int64
	if err := database.GetDB().Model(&model.ShopOrder{}).
		Where("tg_user_id = ? AND status = ?", tgUserID, "pending").Count(&pending).Error; err != nil {
		return nil, err
	}
	if pending >= shopMaxPending {
		return nil, ErrShopTooManyPending
	}
	order := &model.ShopOrder{
		TgUserID: tgUserID, TgName: tgName, PlanID: plan.Id, PlanName: plan.Name, Kind: plan.Kind,
		Method: method, Amount: PlanPrice(plan, method), Receipt: receipt, ReceiptKind: receiptKind, Status: "pending",
	}
	if err := database.GetDB().Create(order).Error; err != nil {
		return nil, err
	}
	announceShopOrder(*order)
	return order, nil
}

func (s *ShopService) GetOrder(id int) (*model.ShopOrder, error) {
	var order model.ShopOrder
	if err := database.GetDB().First(&order, id).Error; err != nil {
		return nil, err
	}
	return &order, nil
}

// ListOrders returns the newest orders first.
func (s *ShopService) ListOrders(limit int) ([]model.ShopOrder, error) {
	var orders []model.ShopOrder
	return orders, database.GetDB().Order("id desc").Limit(limit).Find(&orders).Error
}

// ClearOrders deletes the decided orders and keeps the waiting ones. An approved order
// without a client is still being fulfilled, and a failure puts it back to pending.
func (s *ShopService) ClearOrders() error {
	return database.GetDB().Where("status = ? OR (status = ? AND client_email <> '')", "rejected", "approved").
		Delete(&model.ShopOrder{}).Error
}

// claim moves a pending order to status; only one admin's tap can win it.
func (s *ShopService) claim(id int, status string) (*model.ShopOrder, error) {
	res := database.GetDB().Model(&model.ShopOrder{}).Where("id = ? AND status = ?", id, "pending").
		Updates(map[string]any{"status": status, "decided_at": time.Now().UnixMilli()})
	if res.Error != nil {
		return nil, res.Error
	}
	if res.RowsAffected == 0 {
		return nil, ErrShopOrderDecided
	}
	return s.GetOrder(id)
}

func (s *ShopService) Reject(id int) (*model.ShopOrder, error) { return s.claim(id, "rejected") }

// Approve creates the bought client; on failure the order goes back to pending.
func (s *ShopService) Approve(id int) (*model.ShopOrder, error) {
	order, err := s.claim(id, "approved")
	if err != nil {
		return nil, err
	}
	email, err := s.fulfil(order)
	if err != nil {
		database.GetDB().Model(order).Updates(map[string]any{"status": "pending", "decided_at": 0})
		return nil, err
	}
	order.ClientEmail = email
	return order, database.GetDB().Model(order).Update("client_email", email).Error
}

func (s *ShopService) fulfil(order *model.ShopOrder) (string, error) {
	plan, err := s.GetPlan(order.PlanID)
	if err != nil {
		return "", fmt.Errorf("plan %d of order %d: %w", order.PlanID, order.Id, err)
	}
	client := model.Client{
		Email:   fmt.Sprintf("tg%d-%d", order.TgUserID, order.Id),
		Enable:  true,
		LimitIP: plan.LimitIP,
		TotalGB: int64(plan.TotalGB) << 30,
		TgID:    order.TgUserID,
		Comment: plan.Name,
	}
	if plan.Days > 0 {
		client.ExpiryTime = time.Now().AddDate(0, 0, plan.Days).UnixMilli()
	}
	payload := &ClientCreatePayload{
		Client:  client,
		Openvpn: plan.Kind == "openvpn" || plan.Kind == "all",
		L2tp:    plan.Kind == "l2tp" || plan.Kind == "all",
	}
	if planUsesInbounds(plan.Kind) {
		payload.InboundIds = plan.InboundIds
	}
	needRestart, err := s.clientService.Create(&s.inboundService, payload)
	if err != nil {
		return "", err
	}
	if needRestart {
		(&XrayService{}).SetToNeedRestart()
	}
	return client.Email, nil
}
