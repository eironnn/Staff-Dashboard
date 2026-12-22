import { Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * Commerce payloads mirror the frontend action inputs (lib/actions.ts).
 * Money fields are peso amounts; services convert to integer centavos
 * (see money.ts) and enforce the frontend's exact validation messages,
 * so DTO checks here stay structural.
 */

/** signOffProduct(id, staffId): the signer must be a vet staff member. */
export class SignOffProductDto {
  @IsString()
  @MaxLength(64)
  staffId!: string;
}

/** addProduct(input). */
export class AddProductDto {
  @IsString()
  @MaxLength(200)
  name!: string;

  @IsString()
  @MaxLength(100)
  need!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  /** Peso price; centavo-exact, >= 0 (service-enforced message). */
  @IsNumber()
  price!: number;

  @IsNumber()
  stock!: number;

  /** Optional YYYY-MM-DD expiry; creates the first batch. */
  @IsOptional()
  @IsString()
  @MaxLength(10)
  expiry?: string;
}

/** updateProduct(id, patch) — also the undo path (caller snapshots prev). */
export class UpdateProductDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsNumber()
  price?: number;

  @IsOptional()
  @IsNumber()
  stock?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  need?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;
}

/** adjustStock(productId, delta). */
export class AdjustStockDto {
  @IsNumber()
  delta!: number;
}

export class PurchaseOrderLineDto {
  @IsString()
  @MaxLength(64)
  productId!: string;

  @IsNumber()
  qty!: number;

  /** Peso unit price locked at order time. */
  @IsNumber()
  unitPrice!: number;
}

/** createPurchaseOrder(input). */
export class CreatePurchaseOrderDto {
  @IsString()
  @MaxLength(64)
  supplierId!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PurchaseOrderLineDto)
  lines!: PurchaseOrderLineDto[];
}

export class RestorePurchaseOrderLineDto {
  @IsString()
  @MaxLength(64)
  productId!: string;

  @IsInt()
  qty!: number;

  /** Peso unit price (frontend snapshot shape). */
  @IsOptional()
  @IsNumber()
  unitPrice?: number;

  /** Centavo unit price (API response snapshot shape). */
  @IsOptional()
  @IsInt()
  unitPriceCentavos?: number;
}

/** restorePurchaseOrder(po): the deleted draft snapshot. */
export class RestorePurchaseOrderDto {
  @IsString()
  @MaxLength(64)
  id!: string;

  @IsString()
  @MaxLength(64)
  supplierId!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => RestorePurchaseOrderLineDto)
  lines!: RestorePurchaseOrderLineDto[];

  @IsOptional()
  @IsEnum(['DRAFT', 'SENT', 'RECEIVED'])
  status?: 'DRAFT' | 'SENT' | 'RECEIVED';
}

/** verifyPickupCode(id, code). */
export class VerifyPickupCodeDto {
  @IsString()
  @MaxLength(32)
  code!: string;
}

/** markInvoicePaid(id, method). Method validated in service for the
 *  frontend's exact { ok: false } message. */
export class MarkInvoicePaidDto {
  @IsOptional()
  @IsString()
  @MaxLength(16)
  method?: string;
}
