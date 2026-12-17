import {
  BaseCollector,
  type CollectorContext,
  type CollectResult,
} from "../base.collector.js";
import Sentry from "@/utils/instrument.js";
import adultChannels from "@/collectors/schedule/source/adult.channels.json" with { type: "json" };
import { fetchEpg, type Channel } from "@/utils/eguide.parser.js";
import { logger } from "@/utils/logger.js";
class EpgScheduler extends BaseCollector<Channel> {
  private countries: { id: string; name: string; baseUrl: string }[] = [
    {
      id: "unitedkingdom",
      name: "United Kingdom",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "canada",
      name: "Canada",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "australia",
      name: "Australia",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "unitedstates",
      name: "United States of America",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "newzealand",
      name: "New Zealand",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "brazil",
      name: "Brazil",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "portugal",
      name: "Portugal",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "spain",
      name: "Spain",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "germany",
      name: "Germany",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "france",
      name: "France",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "italy",
      name: "Italy",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      id: "qatar",
      name: "Qatar",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      name: "Argentina",
      id: "argentina",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      name: "Mexico",
      id: "mexico",
      baseUrl: "https://www.open-epg.com/files/",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_US_SPORTS1",
      name: "United States of America",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_US_LOCALS1",
      name: "United States of America",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_US2",
      name: "United States of America",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_UK1",
      name: "United Kingdom",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_CA2",
      name: "Canada",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_DE1",
      name: "Germany",
    },
    {
      baseUrl: "https://epgshare01.online/epgshare01/",
      id: "epg_ripper_FR1",
      name: "France",
    },
  ];
  schedule = "30 01 * * *";
  name = "EPG Scheduler";
  private blockedTitles = ["no event today"];
  private buildUrl(country: string, baseUrl: string) {
    return `${baseUrl}${country}.xml.gz`;
  }
  private async fetchScheduleEpg(url: string): Promise<Channel[]> {
    try {
      const epg = await fetchEpg(url);
      return epg.filter((a) => !adultChannels.includes(a.id));
    } catch (error) {
      Sentry.captureException(error);
      logger.error({ error }, "Failed to fetch schedule");
      return [];
    }
  }
  async collect(
    ctx: CollectorContext,
  ): Promise<Omit<CollectResult<Channel>, "job" | "durationMs">> {
    try {
      let stored = 0;
      let fetched = 0;
      let skipped = 0;

      for (const country of this.countries) {
        ctx.log.info({ country: country.name }, "collect started");
        try {
          const url = this.buildUrl(country.id, country.baseUrl);
          const schedules = await this.fetchScheduleEpg(url);
          await ctx.db.orm.public.Channel.createAndCount(
            schedules.map((a) => ({
              country: country.name,
              name: a.name,
              category: this.classifyChannel(a.name),
              slug: this.slugify(a.name),
              poster: a.logo,
            })),
            {
              onConflict: "skip",
              conflictOn: ["country", "slug"],
            },
          );
          const slugs = this.getUniqueArray(
            schedules.map((a) => this.slugify(a.name)),
          );
          const channels = await ctx.db.orm.public.Channel.select(
            "id",
            "slug",
            "country",
          )
            .where((a) => a.slug.in(slugs))
            .all();
          ctx.log.info({ schedules: schedules.length }, "channels fetched");
          for (const schedule of schedules) {
            const channel = channels.find(
              (a) =>
                a.slug == this.slugify(schedule.name) &&
                a.country == country.name,
            );
            if (channel?.id) {
              fetched += 1;
              await ctx.db.orm.public.Schedule.createAndCount(
                schedule.schedule
                  .filter(
                    (a) =>
                      !this.blockedTitles.includes(
                        a.title?.toLowerCase() ?? "",
                      ),
                  )
                  .map((a) => ({
                    channelId: channel.id,
                    date: a.startTime,
                    startTime: a.startTime,
                    endTime: a.endTime,
                    name: a.title,
                    description: a?.description,
                    poster: schedule.logo,
                  })),
                {
                  onConflict: "skip",
                },
              );
              stored += schedules.length;
            }
          }
        } catch (error) {
          ctx.log.error({ error }, "collect failed");
          Sentry.captureException(error);
          skipped += 1;
        }
        ctx.log.info({ country: country.name }, "collect finished");
      }
      return {
        fetched: fetched,
        stored: stored,
        skipped,
      };
    } catch (error) {
      ctx.log.error({ error }, "collect failed");
      Sentry.captureException(error);
      return {
        fetched: 0,
        stored: 0,
        error: String(error),
        skipped: 0,
      };
    }
  }
}

export default EpgScheduler;
