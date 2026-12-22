import { Controller, Get } from '@nestjs/common';
import { ServicesService } from './services.service';

/** Authenticated (global JWT guard), all roles; read-only catalog. */
@Controller('services')
export class ServicesController {
  constructor(private readonly services: ServicesService) {}

  @Get()
  list() {
    return this.services.list();
  }
}
