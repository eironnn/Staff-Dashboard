import { Module } from '@nestjs/common';
import { BillingService } from './billing.service';
import {
  BillingController,
  OrdersController,
  ProductsController,
  PurchaseOrdersController,
  SuppliersController,
} from './commerce.controller';
import { InventoryService } from './inventory.service';
import { OrdersService } from './orders.service';

@Module({
  controllers: [
    ProductsController,
    SuppliersController,
    PurchaseOrdersController,
    OrdersController,
    BillingController,
  ],
  exports: [InventoryService, OrdersService, BillingService],
  providers: [InventoryService, OrdersService, BillingService],
})
export class CommerceModule {}
