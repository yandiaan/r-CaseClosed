import { reddit as devvitReddit, type RedditClient } from '@devvit/web/server';

export interface SubmitCommentOptions {
  id: `t1_${string}` | `t3_${string}`;
  text: string;
  runAs?: 'USER' | 'APP';
}

export interface SubmitCommentResult {
  id: string;
  url: string;
}

export interface SetUserFlairInput {
  subredditName: string;
  username: string;
  text?: string;
  cssClass?: string;
  textColor?: 'light' | 'dark';
  backgroundColor?: string;
}

/**
 * Minimal Reddit API surface needed by CaseClosed API routes so handlers can
 * use the real Devvit `reddit` client in production and a fake in tests.
 */
export interface RedditLike {
  submitComment(options: SubmitCommentOptions): Promise<SubmitCommentResult>;
  setUserFlair(options: SetUserFlairInput): Promise<void>;
  removeUserFlair(subredditName: string, username: string): Promise<void>;
  getSnoovatarUrl?(username: string): Promise<string | undefined>;
}

export function createDevvitRedditAdapter(
  client: RedditClient = devvitReddit,
): RedditLike {
  return {
    async submitComment(options) {
      const comment = await client.submitComment(options);
      return {
        id: comment.id,
        url: comment.url,
      };
    },
    setUserFlair: (options) => client.setUserFlair(options),
    removeUserFlair: (subredditName, username) =>
      client.removeUserFlair(subredditName, username),
    getSnoovatarUrl: (username) => client.getSnoovatarUrl(username),
  };
}
