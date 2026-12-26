import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/authenticated-user';
import { RequireCapability } from '../auth/decorators/capability.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { ClientsService, type ClientWithPets } from './clients.service';
import { RegisterClientDto } from './dto';

/** Clients capability is all-role (lib/access.ts); authenticated only. */
@RequireCapability('clients')
@Controller('clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  list(): Promise<ClientWithPets[]> {
    return this.clients.list();
  }

  @Get(':id')
  get(@Param('id') id: string): Promise<ClientWithPets> {
    return this.clients.get(id);
  }

  @Post()
  register(
    @CurrentUser() actor: AuthenticatedUser,
    @Body() dto: RegisterClientDto,
  ): Promise<ClientWithPets> {
    return this.clients.register(actor, dto);
  }

  @Post(':id/undo-register')
  undoRegister(
    @CurrentUser() actor: AuthenticatedUser,
    @Param('id') id: string,
  ): Promise<{ ok: true }> {
    return this.clients.undoRegister(actor, id);
  }
}
