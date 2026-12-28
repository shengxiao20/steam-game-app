import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import type { User } from '@steam-forum/contracts';
import { CurrentUser, SessionGuard } from '../auth/auth.guards';
import { AppIdDto } from '../common/dto';
import { LibraryInputDto, LibraryQueryDto, LookupDto, RevisionDto } from './library.dto';
import { LibraryService } from './library.service';
import { RecommendationService } from './recommendation.service';

@Controller('library')
@UseGuards(SessionGuard)
export class LibraryController {
  constructor(private readonly library: LibraryService, private readonly recommendations: RecommendationService) {}

  @Get()
  list(@CurrentUser() user: User, @Query() query: LibraryQueryDto) { return this.library.list(user.id, query); }

  @Get('games')
  lookup(@CurrentUser() user: User, @Query() query: LookupDto) {
    return this.library.lookup(user.id, query.ids.split(',').map(Number));
  }

  @Get('games/:appid')
  async record(@CurrentUser() user: User, @Param() game: AppIdDto) {
    return (await this.library.lookup(user.id, [game.appid]))[0];
  }

  @Put('games/:appid')
  save(@CurrentUser() user: User, @Param() game: AppIdDto, @Body() input: LibraryInputDto) {
    return this.library.save(user.id, game.appid, input);
  }

  @Patch('games/:appid')
  change(@CurrentUser() user: User, @Param() game: AppIdDto, @Body() input: LibraryInputDto) {
    return this.library.save(user.id, game.appid, input, true);
  }

  @Delete('games/:appid')
  remove(@CurrentUser() user: User, @Param() game: AppIdDto, @Query() query: RevisionDto) {
    return this.library.remove(user.id, game.appid, query.version);
  }

  @Delete('ratings/:appid')
  clearRating(@CurrentUser() user: User, @Param() game: AppIdDto, @Query() query: RevisionDto) {
    return this.library.remove(user.id, game.appid, query.version, true);
  }

  @Post('history/:appid')
  view(@CurrentUser() user: User, @Param() game: AppIdDto) { return this.library.history(user.id, game.appid); }

  @Delete('history')
  clear(@CurrentUser() user: User) { return this.library.history(user.id); }

  @Get('recommendations')
  suggest(@CurrentUser() user: User) { return this.recommendations.suggest(user.id); }
}
