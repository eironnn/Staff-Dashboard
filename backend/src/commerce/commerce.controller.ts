import { Throttle } from '@nestjs/throttler';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { BillingService } from './billing.service';
import {
  AddProductDto,
  AdjustStockDto,
  CreateOrderDto,
  CreatePurchaseOrderDto,
  CreateSupplierDto,
  MarkInvoicePaidDto,
  RecordOrderPaymentDto,
  RestorePurchaseOrderDto,
  SignOffProductDto,
  UpdateProductDto,
  UpdateSupplierDto,
  VerifyPickupCodeDto,
} from './dto';
import { InventoryService } from './inventory.service';
import { OrdersService } from './orders.service';

/**
 * Inventory: inventoryManage is all-role; sign-off routes are
 * Admin/Doctor (inventorySignoff). Literal `batches` before `:id`.
 */
@RequireCapability('inventoryManage')
@Controller('products')
export class ProductsController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list() {
    return this.inventory.listProducts();
  }

  @Get('batches')
  batches() {
    return this.inventory.listBatches();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.inventory.getProduct(id);
  }

  @Post()
  add(@CurrentUser() actor: AuthenticatedUser, @Body() dto: AddProductDto) {
    return this.inventory.addProduct(actor, dto);
  }

  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateProductDto,
  ) {
    return this.inventory.updateProduct(actor, id, dto);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.deleteProduct(actor, id);
  }

  @RequireCapability('inventorySignoff')
  @Post(':id/sign-off')
  signOff(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: SignOffProductDto,
  ) {
    return this.inventory.signOffProduct(actor, id, dto);
  }

  @RequireCapability('inventorySignoff')
  @Post(':id/undo-sign-off')
  undoSignOff(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inventory.undoSignOffProduct(actor, id);
  }

  @Post(':id/adjust-stock')
  adjustStock(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: AdjustStockDto,
  ) {
    return this.inventory.adjustStock(actor, id, dto);
  }
}

/**
 * Suppliers: reads inventoryManage (all roles); writes admin-only
 * (settingsClinic, locked — roles-editor overrides cannot grant).
 * The service re-checks the capability.
 */
@RequireCapability('inventoryManage')
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list() {
    return this.inventory.listSuppliers();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.inventory.getSupplier(id);
  }

  @RequireCapability('settingsClinic')
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateSupplierDto,
  ) {
    return this.inventory.createSupplier(actor, dto);
  }

  @RequireCapability('settingsClinic')
  @Patch(':id')
  update(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.inventory.updateSupplier(actor, id, dto);
  }

  /** Deactivate (soft delete; undo via PATCH { active: true }). */
  @RequireCapability('settingsClinic')
  @Delete(':id')
  deactivate(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inventory.deactivateSupplier(actor, id);
  }
}

/** Purchase orders: inventoryManage (all roles). `restore` is literal. */
@RequireCapability('inventoryManage')
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  list() {
    return this.inventory.listPurchaseOrders();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.inventory.getPurchaseOrder(id);
  }

  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreatePurchaseOrderDto,
  ) {
    return this.inventory.createPurchaseOrder(actor, dto);
  }

  @Post('restore')
  restore(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RestorePurchaseOrderDto,
  ) {
    return this.inventory.restorePurchaseOrder(actor, dto);
  }

  @Post(':id/send')
  send(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.sendPurchaseOrder(actor, id);
  }

  @Post(':id/unsend')
  unsend(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.unsendPurchaseOrder(actor, id);
  }

  @Post(':id/mark-received')
  markReceived(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inventory.markPurchaseOrderReceived(actor, id);
  }

  @Post(':id/unmark-received')
  unmarkReceived(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.inventory.unmarkPurchaseOrderReceived(actor, id);
  }

  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.inventory.deletePurchaseOrder(actor, id);
  }
}

/**
 * Orders: ordersAdvance is all-role; cancel/undo-cancel are Admin only
 * (ordersCancelRefund). The service re-checks both.
 */
@RequireCapability('ordersAdvance')
@Controller('orders')
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  list() {
    return this.orders.list();
  }

  @Get(':id')
  get(@Param('id') id: string) {
    return this.orders.get(id);
  }

  /** Create an unpaid pickup order (server-derived prices). */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post()
  create(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: CreateOrderDto,
  ) {
    return this.orders.create(actor, dto);
  }

  /** Record payment: PENDING_PAYMENT -> PAID, method allowlisted. */
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post(':id/record-payment')
  recordPayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: RecordOrderPaymentDto,
  ) {
    return this.orders.recordPayment(actor, id, dto.method);
  }

  @Post(':id/unrecord-payment')
  unrecordPayment(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.orders.unrecordPayment(actor, id);
  }

  /** Undo of create: deletes an unpaid order only. */
  @Delete(':id')
  remove(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.orders.deleteOrder(actor, id);
  }

  @Post(':id/advance')
  advance(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.orders.advance(actor, id);
  }

  @Post(':id/step-back')
  stepBack(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.orders.stepBack(actor, id);
  }

  @Post(':id/verify-pickup')
  verifyPickup(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: VerifyPickupCodeDto,
  ) {
    return this.orders.verifyPickup(actor, id, dto.code);
  }

  @Post(':id/undo-pickup')
  undoPickup(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.orders.undoPickup(actor, id);
  }

  @RequireCapability('ordersCancelRefund')
  @Post(':id/cancel')
  cancel(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.orders.cancel(actor, id);
  }

  @RequireCapability('ordersCancelRefund')
  @Post(':id/undo-cancel')
  undoCancel(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.orders.undoCancel(actor, id);
  }
}

/** Billing: Admin/Doctor only (billing capability). Service re-checks. */
@RequireCapability('billing')
@Controller('billing')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  @Get('invoices')
  invoices(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.listInvoices(actor);
  }

  @Get('invoices/:id')
  invoice(@CurrentUser() actor: AuthenticatedUser, @Param('id') id: string) {
    return this.billing.getInvoice(actor, id);
  }

  @Post('invoices/:id/mark-paid')
  markPaid(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
    @Body() dto: MarkInvoicePaidDto,
  ) {
    return this.billing.markInvoicePaid(actor, id, dto.method);
  }

  @Post('invoices/:id/unmark-paid')
  unmarkPaid(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.billing.unmarkInvoicePaid(actor, id);
  }

  @Get('refunds')
  refunds(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.listRefunds(actor);
  }

  /** Display/copy only; no redemption endpoint exists. */
  @Get('promo-codes')
  promoCodes(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.listPromoCodes(actor);
  }

  @Get('summary')
  summary(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.summary(actor);
  }

  @Get('day-close')
  dayClose(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.getDayClose(actor);
  }

  @Post('day-close/close')
  closeDay(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.closeDay(actor);
  }

  @Post('day-close/reopen')
  reopenDay(@CurrentUser() actor: AuthenticatedUser) {
    return this.billing.reopenDay(actor);
  }
}
