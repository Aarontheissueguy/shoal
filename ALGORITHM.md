# How For You works

For You picks posts for you **on your device**. There is no Shoal server: the app talks to your
Mastodon server, and to other public servers for posts yours doesn't have. It asks those without
signing in, for example for the posts of a hashtag.

It works in four steps.

## 1. Gather

Posts come from up to 14 places, and each can be switched off per feed:

- **Your side:** your home timeline, your lists, hashtags you follow.
- **Your topics:** their hashtags, keyword search, groups (Lemmy, PieFed) and community servers.
- **Near you:** hashtags you like but don't follow, accounts your follows boost a lot, and people
  who liked the same posts as you.
- **Trending:** on your server, on other servers, and posts about trending links. Your server's
  local timeline is there too, but off in most feeds.

How much is gathered depends on the search budget (Light, Normal, Aggressive, Max; Aggressive is
the default). A gather asks your own server at most 60 to 230 times for posts, 170 by default.
Mastodon allows 300 requests in 5 minutes. The app keeps up to 8,000 posts.

It also reads your follows, likes, bookmarks, posts and notifications to see who and what you care
about, at most every 6 hours. Likes and replies count half as much after 30 days.

## 2. Filter

Left out before anything is scored: your own posts, direct messages, blocked or muted accounts and
servers, your filtered and muted words, single comments from groups, topics you hide, and posts
older than the feed allows (48 hours by default). Posts from strangers also need a little response
first: 2 likes, boosts or replies in most feeds, unless they are trending.

## 3. Score

Every post gets points from 27 signals: people you interact with, topics, popularity, content and
wellbeing. Each signal has a slider from −5 (avoid) to +5 (prefer).

    score = half the sum of (slider × signal) − age + a little chance

A signal is mostly a number from 0 to 1. Age is counted in half-lives: 8 hours in Balanced, 2 in
Chronological+, 36 in Quiet voices. In Balanced, one full point is worth about 6 hours of
freshness. Popularity is measured against the other posts gathered. In Balanced, angry language,
hashtag walls and posts you have already seen lose points.

## 4. Mix

The list is then built post by post. Each further post by the same author, or with the same
hashtag, loses points, so nobody floods the feed. Every feed also has a share of posts from people
you don't follow: about 30% in Balanced, 85% in Discover, none in Chronological+. A clearly better
post may still jump the queue.

Your own new posts stay on top for 2 hours, so you can see they went out.

Every post shows up to two reasons: the signals that helped it most, or where it came from. After
150 posts in most feeds, a marker says you are caught up.

## Feeds and topics

A **feed** is a way to rank: a set of sliders, sources and filters. Eight are built in, two of them
("spicy") rank the way big platforms do. You can change them and make your own.

A **topic** is something to read about: hashtags, keywords, groups and servers. Pick one to see
only its posts, ranked by the feed you are in, or add it to a feed to mix it in.

**Learning** is off unless you turn it on. Then likes, boosts, replies, bookmarks and opened posts
move the sliders a little, by 2.5 at most, and you can see and reset every change.

**Watch** ranks videos the same way, from Mastodon and Loops, and goes back 60 days.

## Where the code is

| What | File |
|---|---|
| Gathering, storing, learning | `engine/src/engine.ts`, `engine/src/sources.ts` |
| Who and what you like | `engine/src/profile.ts` |
| Signals | `engine/src/features.ts` |
| Filters, score, mix, reasons | `engine/src/rank.ts` |
| Feeds, sliders and their defaults | `engine/src/presets.ts` |
| Topics | `engine/src/topics.ts` |
| Watch | `engine/src/videos.ts`, `engine/src/loops.ts` |
| The pages | `src/shoal/foryou/`, `src/shoal/watch/` |
