import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import type { User } from '@steam-forum/contracts';
import { AdminOnly, CurrentUser, SignedIn } from '../auth/auth.guards';
import { AppIdDto, PaginationDto, ReplyDto, ThreadDto } from '../common/dto';
import { ForumService } from './forum.service';

@Controller()
export class ForumController {
  constructor(private readonly forum: ForumService) {}
  @Get('games/:appid/threads')
  listThreads(@Param() input: AppIdDto, @Query() page: PaginationDto) { return this.forum.listThreads(input.appid, page); }
  @Post('games/:appid/threads') @SignedIn()
  createThread(@Param() input: AppIdDto, @Body() body: ThreadDto, @CurrentUser() user: User) { return this.forum.createThread(input.appid, body, user); }
  @Get('threads/:id')
  thread(@Param('id', ParseUUIDPipe) id: string) { return this.forum.thread(id); }
  @Patch('threads/:id') @SignedIn()
  editThread(@Param('id', ParseUUIDPipe) id: string, @Body() body: ThreadDto, @CurrentUser() user: User) { return this.forum.editThread(id, body, user); }
  @Delete('threads/:id') @SignedIn() @HttpCode(204)
  removeThread(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) { return this.forum.removeThread(id, user); }
  @Post('threads/:id/hide') @AdminOnly() @HttpCode(204)
  hideThread(@Param('id', ParseUUIDPipe) id: string) { return this.forum.hideThread(id); }
  @Get('threads/:id/replies')
  listReplies(@Param('id', ParseUUIDPipe) id: string, @Query() page: PaginationDto) { return this.forum.listReplies(id, page); }
  @Post('threads/:id/replies') @SignedIn()
  createReply(@Param('id', ParseUUIDPipe) id: string, @Body() body: ReplyDto, @CurrentUser() user: User) { return this.forum.createReply(id, body, user); }
  @Patch('replies/:id') @SignedIn()
  editReply(@Param('id', ParseUUIDPipe) id: string, @Body() body: ReplyDto, @CurrentUser() user: User) { return this.forum.editReply(id, body, user); }
  @Delete('replies/:id') @SignedIn() @HttpCode(204)
  removeReply(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: User) { return this.forum.removeReply(id, user); }
  @Post('replies/:id/hide') @AdminOnly() @HttpCode(204)
  hideReply(@Param('id', ParseUUIDPipe) id: string) { return this.forum.hideReply(id); }
}
