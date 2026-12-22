import { BrowserAccess, type SourceImplementation } from '@inkcre/core'
import { CollectConfigSchema, SourceConfigSchema } from './schema.ts'
import { favoriteGraph } from './graph.ts'
import { startProgress, type SubtitleProgress } from './progress.ts'
import { BilibiliRepository } from './repository.ts'
import { FavoriteSession } from './site.ts'
import { collectFavorites } from './collect.ts'
import { readSubtitles, type SubtitleOriginal } from './subtitles.ts'

export const bilibiliSource: SourceImplementation<typeof CollectConfigSchema, null> = {
  collectConfig: CollectConfigSchema,
  backfillConfig: null,
  canCollect(source) {
    const config = SourceConfigSchema.safeParse(source.config)
    return config.success && BrowserAccess.hasBinding(config.data.provider)
  },
  async collect(source, _job, options, signal) {
    const config = SourceConfigSchema.parse(source.config)
    const repository = new BilibiliRepository()
    await BrowserAccess.withPage(
      { provider: config.provider, target: { kind: 'new-background' }, signal },
      async (page) => {
        const session = new FavoriteSession(page, config)
        const attemptedSubtitles = new Set<string>()
        const progress = startProgress(source.state, config)
        const subtitleProgress: SubtitleProgress | undefined = options.include_subtitles
          ? { started_at: progress.last_run.started_at, tracks: 0, failures: 0 }
          : undefined
        await collectFavorites(
          config,
          progress,
          options,
          signal,
          session,
          async (account, current, next) => {
            const originals: SubtitleOriginal[] = []
            if (subtitleProgress) {
              for (const item of current.items) {
                if (
                  item.membership.availability !== 'available' ||
                  attemptedSubtitles.has(item.video.aid)
                )
                  continue
                attemptedSubtitles.add(item.video.aid)
                await session.account()
                try {
                  const result = await readSubtitles(page, item.video, signal)
                  for (const original of result.originals) originals.push(original)
                  subtitleProgress.failures += result.failures
                } catch {
                  signal.throwIfAborted()
                  subtitleProgress.failures++
                }
              }
              subtitleProgress.tracks += originals.length
            }
            await repository.reconcilePage(
              source,
              favoriteGraph(account, current),
              next,
              originals,
              subtitleProgress
            )
          }
        )
      }
    )
  },
}
