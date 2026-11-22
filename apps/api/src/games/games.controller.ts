import { Controller, Get, Param, Query } from '@nestjs/common';
import { AppIdDto, GameQueryDto } from '../common/dto';
import { GamesService } from './games.service';

@Controller('games')
export class GamesController {
  constructor(private readonly games: GamesService) {}
  @Get('filters') filters() { return this.games.filters(); }
  @Get() list(@Query() input: GameQueryDto) { return this.games.list(input); }
  @Get(':appid') detail(@Param() input: AppIdDto) { return this.games.detail(input.appid); }
}
