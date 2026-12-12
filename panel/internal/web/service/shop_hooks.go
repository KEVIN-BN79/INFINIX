package service

import (
	"sync"

	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database"
	"github.com/KEVIN-BN79/INFINIX/panel/v3/internal/database/model"
)

// shopHooks lets the bots plug in without import cycles: announcers tell admin
// channels about a new order, the deliverer sends the buyer a decision.
var shopHooks struct {
	sync.RWMutex
	announcers map[string]func(model.ShopOrder)
	deliver    func(model.ShopOrder)
}

// RegisterShopAnnouncer adds (or replaces, by name) a new-order announcer.
func RegisterShopAnnouncer(name string, fn func(model.ShopOrder)) {
	shopHooks.Lock()
	defer shopHooks.Unlock()
	if shopHooks.announcers == nil {
		shopHooks.announcers = map[string]func(model.ShopOrder){}
	}
	shopHooks.announcers[name] = fn
}

// SetShopDeliverer sets who tells the buyer that an order was approved or rejected.
func SetShopDeliverer(fn func(model.ShopOrder)) {
	shopHooks.Lock()
	shopHooks.deliver = fn
	shopHooks.Unlock()
}

var shopStateAnnouncers sync.Map // name -> func(open bool)

// RegisterShopStateAnnouncer adds (or replaces, by name) a listener told when sales open or close.
func RegisterShopStateAnnouncer(name string, fn func(open bool)) { shopStateAnnouncers.Store(name, fn) }

func announceShopState(open bool) {
	shopStateAnnouncers.Range(func(_, fn any) bool {
		go fn.(func(bool))(open)
		return true
	})
}

func announceShopOrder(order model.ShopOrder) {
	shopHooks.RLock()
	defer shopHooks.RUnlock()
	for _, fn := range shopHooks.announcers {
		go fn(order)
	}
}

// Decide approves or rejects a pending order, then hands the outcome to the buyer.
func (s *ShopService) Decide(id int, approve bool) (*model.ShopOrder, error) {
	var order *model.ShopOrder
	var err error
	if approve {
		order, err = s.Approve(id)
	} else {
		order, err = s.Reject(id)
	}
	if err != nil {
		return nil, err
	}
	shopHooks.RLock()
	deliver := shopHooks.deliver
	shopHooks.RUnlock()
	if deliver != nil {
		deliver(*order)
	}
	return order, nil
}

// ListPendingOrders returns undecided orders, oldest first.
func (s *ShopService) ListPendingOrders(limit int) ([]model.ShopOrder, error) {
	var orders []model.ShopOrder
	return orders, database.GetDB().Where("status = ?", "pending").Order("id asc").Limit(limit).Find(&orders).Error
}
