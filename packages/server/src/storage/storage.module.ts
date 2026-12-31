import { Global, Module } from '@nestjs/common';
import { PostgresStoreService } from './postgres-store.service';
import { StructuredDataService } from './structured-data.service';

@Global()
@Module({
  providers: [PostgresStoreService, StructuredDataService],
  exports: [PostgresStoreService, StructuredDataService],
})
export class StorageModule {}
