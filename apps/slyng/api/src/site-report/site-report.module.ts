import { Module } from '@nestjs/common';
import { IdpModule } from '../idp/idp.module';
import { SiteReportController } from './site-report.controller';
import { SiteReportService } from './site-report.service';

@Module({
	imports: [IdpModule],
	controllers: [SiteReportController],
	providers: [SiteReportService]
})
export class SiteReportModule {}
