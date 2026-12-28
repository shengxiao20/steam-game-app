import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { GamesModule } from '../games/games.module';
import { LibraryController } from './library.controller';
import { LibraryService } from './library.service';
import { RecommendationService } from './recommendation.service';

@Module({ imports: [AuthModule, GamesModule], controllers: [LibraryController], providers: [LibraryService, RecommendationService] })
export class LibraryModule {}
