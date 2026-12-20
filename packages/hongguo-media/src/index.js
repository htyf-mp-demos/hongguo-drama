// TODO(htyf-native): custom CMS sources need safe per-hop redirect/DNS validation before import and playback; see docs/htyf-migration-gaps.md.
const { fetchAppPlayUrl } = require('./app-source');
const { browseList } = require('./hongguo-app-catalog');
const { searchApp } = require('./hongguo-app-search');
const { fetchActorRankings, fetchActorDetail, fetchActorWorks } = require('./hongguo-actor');
const { fetchEpisodeList } = require('./episodes');
const { fetchPublicDetails } = require('./public-details');
const { searchDrama, browseDrama } = require('./discovery');
const { findRelatedSeasons } = require('./season-finder');
const { createSourcePackService } = require('./source-pack');
const { fetchDanmaku, setIdentityProvider } = require('./danmaku');
const { newDeviceId } = require('./danmaku-sign');
const { decryptMp4Buffer, createMp4StreamingPlan } = require('./mp4');
const { rewriteLocalMp4 } = require('./local-mp4');
const { parsePlayerRange, prepareRangePlan, readPlannedRange } = require('./range-stream');

module.exports = {
  fetchAppPlayUrl, browseList, searchApp, searchDrama, browseDrama, findRelatedSeasons, createSourcePackService,
  fetchActorRankings, fetchActorDetail, fetchActorWorks,
  fetchEpisodeList, fetchPublicDetails, decryptMp4Buffer, createMp4StreamingPlan, rewriteLocalMp4,
  fetchDanmaku, setDanmakuIdentityProvider: setIdentityProvider, newDanmakuDeviceId: newDeviceId,
  parsePlayerRange, prepareRangePlan, readPlannedRange,
};
