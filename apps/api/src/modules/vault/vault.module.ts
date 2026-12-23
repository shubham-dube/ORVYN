import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Injectable,
  Module,
  type OnModuleInit,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  LinkAnswerRequest,
  LinkAskRequest,
  LinkOpenRequest,
  LinkPartsRequest,
  MakeLinkRequest,
  VAULT_ITEM,
  VAULT_KEYS,
  VaultItemFields,
  VaultKeysFields,
} from '@orvyn/contracts';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ZodPipe } from '../../common/zod.pipe';
import { and, eq, isNull } from 'drizzle-orm';
import { DB, type Db } from '../../db/db.module';
import { Auth, type AuthContext, Public, RequireEntitlement } from '../auth/auth.decorators';
import { VaultLinksService } from './links.service';
import { Rejected, SyncRegistry } from '../sync/sync.registry';
import { SyncModule } from '../sync/sync.module';
import { tableEntity } from '../sync/table-entity';
import { vaultItems, vaultKeys } from './vault.schema';

/**
 * The Vault holds only what it cannot read (ADR-0004). There is deliberately no service here that decrypts, searches or
 * summarises anything, and no tool for the AI: the module exports nothing.
 */
@Injectable()
class VaultEntities implements OnModuleInit {
  constructor(private readonly registry: SyncRegistry) {}
  onModuleInit(): void {
    const keys = tableEntity({
      name: VAULT_KEYS,
      entitlement: 'vault',
      table: vaultKeys,
      schema: VaultKeysFields,
      // exactly one record per person, addressed by their own id
      validate: async (_tx, ownerId, _f, id) => {
        if (id !== ownerId) throw new Rejected('vault keys id must be your own id');
      },
    });
    this.registry.register({
      ...keys,
      // losing the keys would lock the person out of everything for good: they are replaced, never deleted
      remove: async () => {
        throw new Rejected('vault keys cannot be deleted');
      },
    });
    this.registry.register(
      tableEntity({ name: VAULT_ITEM, entitlement: 'vault', table: vaultItems, schema: VaultItemFields }),
    );
  }
}

/**
 * The same ciphertext sync serves, in one call, for devices that keep no copy of everything else (the extension,
 * ADR-0017). Nothing here can be read by the server.
 */
@Controller('vault')
@RequireEntitlement('vault')
export class VaultController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get('box')
  async box(@Auth() a: AuthContext) {
    const [keys] = await this.db
      .select({ pass: vaultKeys.pass, recovery: vaultKeys.recovery })
      .from(vaultKeys)
      .where(and(eq(vaultKeys.ownerId, a.userId), isNull(vaultKeys.deletedAt)));
    const items = await this.db
      .select({ id: vaultItems.id, blob: vaultItems.blob })
      .from(vaultItems)
      .where(and(eq(vaultItems.ownerId, a.userId), isNull(vaultItems.deletedAt)));
    return { keys: keys ?? null, items };
  }
}

/** The owner's side of secure links (ADR-0025): make, add photos, list with what happened, answer, end. */
@Controller('vault/links')
@RequireEntitlement('vault')
export class VaultLinksController {
  constructor(private readonly links: VaultLinksService) {}

  @Post()
  @HttpCode(200)
  make(@Auth() a: AuthContext, @Body(new ZodPipe(MakeLinkRequest)) b: MakeLinkRequest) {
    return this.links.make(a.userId, b);
  }

  @Post(':id/parts')
  @HttpCode(204)
  async parts(
    @Auth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(LinkPartsRequest)) b: LinkPartsRequest,
  ) {
    await this.links.addParts(a.userId, id, b);
  }

  @Get()
  list(@Auth() a: AuthContext) {
    return this.links.list(a.userId);
  }

  @Post(':id/end')
  @HttpCode(204)
  async end(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    await this.links.endNow(a.userId, id);
  }

  @Post(':id/longer')
  @HttpCode(200)
  longer(@Auth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.links.longer(a.userId, id);
  }

  /** Allow some pieces (approved on the device: fingerprint in the app, the Vault password on the web), or none. */
  @Post('asks/:askId/answer')
  @HttpCode(200)
  answer(
    @Auth() a: AuthContext,
    @Param('askId', ParseUUIDPipe) askId: string,
    @Body(new ZodPipe(LinkAnswerRequest)) b: LinkAnswerRequest,
  ) {
    return this.links.answer(a.userId, askId, b);
  }
}

/** The other person's side: no account, only the link and its password (ADR-0025). */
@Controller('l')
export class PublicLinksController {
  constructor(private readonly links: VaultLinksService) {}

  @Public()
  @Get(':id')
  meta(@Param('id', ParseUUIDPipe) id: string) {
    return this.links.meta(id);
  }

  @Public()
  @Post(':id/open')
  @HttpCode(200)
  open(
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodPipe(LinkOpenRequest)) b: z.infer<typeof LinkOpenRequest>,
    @Req() req: FastifyRequest,
  ) {
    return this.links.open(id, b.check, {
      ip: req.ip ?? '',
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
      headers: req.headers,
    });
  }

  @Public()
  @Post(':id/ask')
  @HttpCode(200)
  ask(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(LinkAskRequest)) b: LinkAskRequest) {
    return this.links.ask(id, b);
  }

  @Public()
  @Get(':id/asks/:askId')
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('askId', ParseUUIDPipe) askId: string,
    @Query('session') session: string,
  ) {
    return this.links.status(id, askId, String(session ?? ''));
  }
}

@Module({
  imports: [SyncModule],
  providers: [VaultEntities, VaultLinksService],
  controllers: [VaultController, VaultLinksController, PublicLinksController],
})
export class VaultModule {}
