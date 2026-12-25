/**
 * AELOKIA Web backend — command registration.
 *
 * Wires the browser implementations to the exact Tauri command names the
 * desktop frontend invokes, so the untouched UI gets a fully working
 * backend: playback (Web Audio), library (IndexedDB), lyrics (LRCLIB),
 * discovery (Audius), prefs (localStorage) and stats.
 */
import { registerCommands, setBackendLoader } from './registry';
import { playerEngine } from './player';
import { audioGraph } from './audio';
import { eqCommands } from './eq';
import { library } from './library';
import { stats } from './stats';
import { lyricsCommands } from './lyrics';
import { dataCommands } from './data';
import { miscCommands } from './misc';
import { eventBus } from './bus';
import { prefs } from './prefs';

let initialized = false;

function init(): void {
  if (initialized) return;
  initialized = true;
  // Apply persisted EQ + volume to the graph lazily — the AudioContext is
  // created on the first user gesture, so audio prefs are applied when it
  // becomes available (audio.ts reads prefs directly).
  playerEngine.applyAudioPrefs();
  // Log a play's artwork into the stats cache whenever a track starts.
  eventBus.subscribe<Record<string, unknown>>('player:snapshot', (snap) => {
    const current = (snap as { current?: { title?: string; artist?: string; artworkUrl?: string } }).current;
    if (current?.artworkUrl) {
      void stats.rememberArtwork(current.title ?? '', current.artist ?? '', current.artworkUrl);
    }
  });
}

setBackendLoader(async () => {
  init();
});

registerCommands({
  /* ─── player ──────────────────────────────────────────────── */
  player_snapshot: () => playerEngine.snapshot(),
  /** Part C: pre-resolve a track's stream URL (hover/focus/top-suggestion intent). */
  player_prefetch: (a) => playerEngine.prefetch(a),
  player_play: (a) => playerEngine.play(a),
  player_play_queue: (a) => playerEngine.playQueue(a),
  player_play_next: (a) => playerEngine.playNext(a),
  player_play_next_all: (a) => playerEngine.playNextAll(a),
  player_add_to_queue: (a) => playerEngine.addToQueue(a),
  player_add_to_queue_all: (a) => playerEngine.addToQueueAll(a),
  player_remove_at: (a) => playerEngine.removeAt(a),
  player_clear_upcoming: () => playerEngine.clearUpcoming(),
  player_move_in_queue: (a) => playerEngine.moveInQueue(a),
  player_toggle: () => playerEngine.toggle(),
  player_resume: () => playerEngine.resume(),
  player_pause: () => playerEngine.pause(),
  player_seek: (a) => playerEngine.seek(a.positionMs),
  player_set_volume: (a) => playerEngine.setVolume(a.volume),
  audio_output_set_volume: (a) => playerEngine.setVolume(a.volume),
  audio_output_toggle_mute: () => playerEngine.toggleMute(),
  player_next: () => playerEngine.next(true),
  player_previous: () => playerEngine.previous(),
  player_seek_to_queue_item: (a) => playerEngine.seekToQueueItem(a),
  player_toggle_shuffle: () => playerEngine.toggleShuffle(),
  player_cycle_repeat: () => playerEngine.cycleRepeat(),
  player_set_speed: (a) => playerEngine.setSpeed(a),
  player_set_pitch: () => undefined,
  player_cycle_speed: () => {
    const steps = [0.75, 1.0, 1.25, 1.5, 2.0];
    const idx = steps.findIndex((s) => Math.abs(s - playerEngine.speed) < 0.05);
    return playerEngine.setSpeed({ speed: steps[(idx + 1) % steps.length] });
  },
  player_set_sleep_timer: (a) => playerEngine.setSleepTimer(a),
  player_retry: () => playerEngine.resume(),
  player_stop_and_clear: () => playerEngine.stopAndClear(),
  player_restore_session: () => playerEngine.restoreSession(),
  player_persist_now: () => playerEngine.persistNow(),
  player_apply_audio_prefs: () => playerEngine.applyAudioPrefs(),
  player_refresh_overlap_prefs: () => playerEngine.refreshOverlapPrefs(),
  player_cancel_crossfade: () => playerEngine.cancelCrossfade(),
  player_debug_mix_state: () => playerEngine.debugMixState(),

  /* ─── spectrum (plugin visualizers, now playing) ──────────── */
  spectrum_subscribe: () => undefined,
  spectrum_unsubscribe: () => undefined,
  spectrum_latest: () => audioGraph.spectrumFrame(),

  /* ─── equalizer ───────────────────────────────────────────── */
  eq_get_state: () => eqCommands.getState(),
  eq_set_enabled: (a) => eqCommands.setEnabled(a),
  eq_toggle_enabled: () => eqCommands.toggleEnabled(),
  eq_set_preset: (a) => eqCommands.setPreset(a),
  eq_set_band_gain: (a) => eqCommands.setBandGain(a),
  eq_set_clarity: (a) => eqCommands.setClarity(a),
  eq_reset: () => eqCommands.reset(),
  eq_presets: () => eqCommands.presets(),
  autoeq_search: (a) => eqCommands.autoeqSearch(a),
  eq_apply_autoeq: (a) => eqCommands.applyAutoeq(a),
  eq_clear_autoeq: () => eqCommands.clearAutoeq(),
  eq_save_user_preset: (a) => eqCommands.saveUserPreset(a),
  eq_delete_user_preset: (a) => eqCommands.deleteUserPreset(a),
  ear_calibration_state: () => null,
  ear_calibration_saved_profiles: () => [],
  ear_calibration_start: () => {
    throw new Error('Ear calibration is coming soon to the web app.');
  },

  /* ─── audio output (browser device set) ───────────────────── */
  audio_output_state: () => miscCommands.audioOutputState(),
  audio_output_refresh_devices: () => miscCommands.audioOutputRefreshDevices(),
  audio_output_select_device: () => miscCommands.audioOutputSelectDevice(),
  audio_output_set_exclusive: () => miscCommands.audioOutputSetExclusive(),
  audio_output_set_bit_perfect: () => miscCommands.audioOutputSetBitPerfect(),

  /* ─── settings / prefs ─────────────────────────────────────── */
  prefs_get: (a) => miscCommands.prefsGet(a),
  prefs_get_all_settings: () => miscCommands.prefsGetAllSettings(),
  prefs_set_bool: (a) => miscCommands.prefsSetBool(a),
  prefs_set_int: (a) => miscCommands.prefsSetInt(a),
  prefs_set_double: (a) => miscCommands.prefsSetDouble(a),
  prefs_set_string: (a) => miscCommands.prefsSetString(a),
  prefs_set_string_list: (a) => miscCommands.prefsSetStringList(a),
  prefs_remove: (a) => miscCommands.prefsRemove(a),
  language_get: () => miscCommands.languageGet(),
  language_set: (a) => miscCommands.languageSet(a),
  language_effective: (a) => miscCommands.languageEffective(a),
  set_window_material: () => miscCommands.setWindowMaterial(),
  window_show_snap_layouts: () => miscCommands.windowShowSnapLayouts(),
  window_set_mini_mode: (a) => miscCommands.windowSetMiniMode(a),
  app_release_memory: () => miscCommands.appReleaseMemory(),
  audio_cache_stats: () => miscCommands.audioCacheStats(),
  audio_cache_clear: () => miscCommands.audioCacheClear(),
  diagnostics_is_verbose: () => miscCommands.diagnosticsIsVerbose(),
  diagnostics_set_verbose: (a) => miscCommands.diagnosticsSetVerbose(a),
  diagnostics_log_info: (a) => miscCommands.diagnosticsLogInfo(a),
  diagnostics_previous_exit_clean: () => miscCommands.diagnosticsPreviousExitClean(),
  diagnostics_session_files: () => miscCommands.diagnosticsSessionFiles(),
  diagnostics_open_log_folder: () => miscCommands.diagnosticsOpenLogFolder(),
  dialog_pick_folder: () => miscCommands.dialogPickFolder(),
  secure_read: (a) => miscCommands.secureRead(a),
  secure_write: (a) => miscCommands.secureWrite(a),
  secure_delete: (a) => miscCommands.secureDelete(a),
  secure_clear_all: () => miscCommands.secureClearAll(),

  /* ─── library ──────────────────────────────────────────────── */
  library_local_folders: () => library.localFolders(),
  library_local_add_folder: () => undefined,
  library_local_forget_folder: () => undefined,
  library_local_rescan: () => undefined,
  library_playlists_all: () => library.playlistsAll(),
  library_playlists_ensure_liked: () => library.ensureLiked(),
  library_playlists_liked_keys: () => library.likedKeys(),
  library_playlists_toggle_liked: (a) => library.toggleLiked(a),
  library_playlists_create: (a) => library.createPlaylist(a),
  library_playlists_rename: (a) => library.renamePlaylist(a),
  library_playlists_set_pinned: (a) => library.setPinned(a),
  library_playlists_set_custom_cover_data: (a) => library.setCustomCoverData(a),
  library_playlists_set_custom_cover: () => undefined,
  library_playlists_delete: (a) => library.deletePlaylist(a),
  library_playlists_add_track: (a) => library.addTrackToPlaylist(a),
  library_playlists_remove_track: (a) => library.removeTrackFromPlaylist(a),
  library_playlists_apply_batch: (a) => library.applyBatch(a),
  library_search_history_load: (a) => library.searchHistoryLoad(a),
  library_search_history_push: (a) => library.searchHistoryPush(a),
  library_search_history_remove: (a) => library.searchHistoryRemove(a),
  library_search_history_clear: () => library.searchHistoryClear(),
  library_exclusions_list: () => library.exclusionsList(),
  library_exclusions_add: (a) => library.exclusionsAdd(a),
  library_exclusions_remove: (a) => library.exclusionsRemove(a),
  library_downloads_all: () => library.downloadsAll(),
  library_downloads_enqueue: (a) => library.downloadsEnqueue(a),
  library_downloads_cancel: (a) => library.downloadsCancel(a),
  library_downloads_cancel_active: () => library.downloadsCancelActive(),
  library_downloads_delete: (a) => library.downloadsDelete(a),
  library_downloads_reorganize: () => library.downloadsReorganize(),
  library_backup_export: () => library.backupExport(),
  library_backup_preview: (a) => library.backupPreview(a),
  library_backup_restore_file: (a) => library.backupRestoreFile(a),
  library_stats_count: () => library.statsCount(),
  library_stats_clear: () => library.statsClear(),
  library_artwork_cache_stats: () => library.artworkCacheStats(),
  library_artwork_cache_clear: () => library.artworkCacheClear(),
  library_snapshot_cache_stats: () => null,
  library_snapshot_cache_clear: () => undefined,
  library_snapshot_cache_delete: () => undefined,
  library_recent_plays: () => null,
  library_plays_for_date: () => null,
  library_active_play_dates: () => [],
  library_index_tracks: () => null,
  library_index_albums: () => null,
  library_index_artists: () => null,
  library_downloads_is_downloaded: () => false,
  library_downloads_local_path: () => null,
  playlist_import_preview: (a) => library.importPreview(a),
  playlist_preview_link: (a) => library.previewLink(a),
  playlist_preview_file: (a) => library.previewFile(a),
  playlist_export_csv: () => null,
  playlist_export_m3u: () => null,
  playlist_detect_link: () => null,

  /* ─── stats ────────────────────────────────────────────────── */
  stats_play_log: () => stats.playLog(),
  stats_compute_listening: (a) => stats.computeListening(a),
  stats_track_genres: (a) => stats.trackGenres(a),

  /* ─── lyrics ───────────────────────────────────────────────── */
  lyrics_fetch: (a) => lyricsCommands.fetch(a),
  lyrics_fetch_provider: (a) => lyricsCommands.fetchProvider(a),
  lyrics_translate: (a) => lyricsCommands.translate(a),
  lyrics_romanize: (a) => lyricsCommands.romanize(a),
  lyrics_get_offset: (a) => lyricsCommands.getOffset(a),
  lyrics_set_offset: (a) => lyricsCommands.setOffset(a),
  lyrics_reset_offset: (a) => lyricsCommands.resetOffset(a),

  /* ─── discovery (Audius) ──────────────────────────────────── */
  yt_fetch_home_shelves: (a) => dataCommands.fetchHomeShelves(a),
  yt_swr_home_shelves: (a) => dataCommands.swrHomeShelves(a),
  yt_search_songs: (a) => dataCommands.searchSongs(a),
  yt_search_artists: (a) => dataCommands.searchArtists(a),
  yt_search_albums: (a) => dataCommands.searchAlbums(a),
  yt_search_playlists: (a) => dataCommands.searchPlaylists(a),
  yt_search_top_result: (a) => dataCommands.searchTopResult(a),
  yt_get_suggestions: (a) => dataCommands.getSuggestions(a),
  yt_fetch_artist_page: (a) => dataCommands.fetchArtistPage(a),
  yt_browse_album: (a) => dataCommands.browseAlbum(a),
  yt_swr_playlist_detail: (a) => dataCommands.swrPlaylistDetail(a),
  yt_fetch_playlist: (a) => dataCommands.fetchPlaylist(a),
  yt_fetch_related_songs: (a) => dataCommands.fetchRelatedSongs(a),
  yt_mood_chips: () => dataCommands.moodChips(),
  yt_browse_shelves: (a) => dataCommands.browseShelves(a),
  yt_get_connection: () => dataCommands.getConnection(),
  yt_fetch_history: () => dataCommands.fetchHistory(),
  yt_swr_history: () => dataCommands.swrHistory(),
  yt_set_artist_subscribed: (a) => dataCommands.setArtistSubscribed(a),
  yt_resolve_album_browse_id: () => null,
  yt_find_best_match: (a) => dataCommands.searchTopResult(a),
  yt_find_best_effort_match: (a) => dataCommands.searchTopResult(a),
  yt_resolve_audio_stream: () => null, // streams resolve inside the player engine
  yt_resolve_music_video: () => null,
  yt_fetch_lyrics_tab: () => null,
  yt_fetch_transcript_cues: () => null,
  yt_fetch_song_details: () => null,
  yt_fetch_account_info: () => null,
  yt_is_auth_stale: () => false,
  yt_check_auth: () => null,
  yt_like_video: () => undefined,
  yt_remove_video_like: () => undefined,
  yt_list_profiles: () => [],
  yt_fetch_available_channels: () => [],
  yt_fetch_liked_songs: () => [],
  yt_swr_liked_songs: () => [],
  yt_swr_account_playlists: () => [],
  yt_fetch_account_playlists: () => [],
  yt_sign_out: () => undefined,
  yt_remove_account: () => undefined,
  yt_library_sync_kick: () => undefined,
  artwork_lookup_artist_banner: (a) => dataCommands.artworkLookupArtistBanner(a),
  aelokia_genre_stations: () => dataCommands.genreStations(),

  /* ─── podcasts ─────────────────────────────────────────────── */
  podcasts_home: () => miscCommands.podcastsHome(),
  podcasts_show: () => null,
  podcasts_more: () => [],
  podcasts_search: () => [],
  podcasts_remember: (a) => miscCommands.podcastsRemember(a),
  podcasts_resume_ms: (a) => miscCommands.podcastsResumeMs(a),

  /* ─── integrations (honest signed-out states) ──────────────── */
  spotify_connected: () => miscCommands.spotifyConnected(),
  spotify_connect_sp_dc: (a) => miscCommands.spotifyConnectSpDc(a),
  spotify_disconnect: () => miscCommands.spotifyDisconnect(),
  spotify_user_playlists: () => [],
  spotify_playlist: () => null,
  spotify_home: () => [],
  spotify_song_radio: () => null,
  spotify_canvas: () => null,
  spotify_verify: () => null,
  lastfm_auth_state: () => miscCommands.lastfmAuthState(),
  lastfm_begin_web_auth: (a) => miscCommands.lastfmBeginWebAuth(a),
  lastfm_complete_web_auth: () => undefined,
  lastfm_enter_guest_mode: (a) => miscCommands.lastfmEnterGuestMode(a),
  lastfm_save_custom_keys: () => undefined,
  lastfm_clear_custom_keys: () => undefined,
  lastfm_sign_out: () => undefined,
  lastfm_clear_error: () => undefined,
  lastfm_scrobble_now_playing: () => undefined,
  lastfm_scrobble_track: () => undefined,
  lastfm_set_loved: () => undefined,
  lastfm_queued_count: () => 0,
  lastfm_recent_tracks: () => [],
  lastfm_stats: () => null,
  lastfm_top_tracks: () => [],
  lastfm_top_artists: () => [],
  lastfm_top_albums: () => [],
  lastfm_profile_stats: () => null,
  scrobbler_swr_recent_tracks: (a) => miscCommands.scrobblerSwrRecentTracks(a),
  extra_scrobblers_connect_listenbrainz: (a) => miscCommands.extraScrobblersConnectListenBrainz(a),
  extra_scrobblers_disconnect_listenbrainz: () => undefined,
  extra_scrobblers_connect_librefm: (a) => miscCommands.extraScrobblersConnectLibreFm(a),
  extra_scrobblers_disconnect_librefm: () => undefined,
  extra_scrobblers_submit: () => undefined,
  discord_presence_update: (a) => miscCommands.discordPresenceUpdate(a),
  discord_presence_shutdown: () => miscCommands.discordPresenceShutdown(),

  /* ─── jam ─────────────────────────────────────────────────── */
  jam_snapshot: () => miscCommands.jamSnapshot(),
  jam_create_room: (a) => miscCommands.jamCreateRoom(a),
  jam_join_room: (a) => miscCommands.jamJoinRoom(a),
  jam_leave: () => undefined,
  jam_send_chat: () => undefined,
  jam_grant_host: () => undefined,
  jam_revoke_host: () => undefined,
  jam_transfer_admin: () => undefined,
  jam_broadcast_queue: () => undefined,
  jam_set_web_guests: () => undefined,
  jam_room_counts: () => [],
  jam_parse_code: () => null,
  jam_invite_link: () => null,
  jam_clear_notice: () => undefined,
  jam_on_player_snapshot: () => undefined,

  /* ─── companion (LAN) ──────────────────────────────────────── */
  companion_status: () => miscCommands.companionStatus(),
  companion_configure: () => miscCommands.companionStatus(),
  companion_allow_library_sync: () => undefined,
  companion_pair_code: () => null,
  companion_revoke: () => undefined,

  /* ─── updates ─────────────────────────────────────────────── */
  updates_check: () => miscCommands.updatesCheck(),
  updates_install: (a) => miscCommands.updatesInstall(a),
  updates_cancel: (a) => miscCommands.updatesCancel(a),

  /* ─── plugins ──────────────────────────────────────────────── */
  plugins_state: () => miscCommands.pluginsState(),
  plugins_set_enabled: (a) => miscCommands.pluginsSetEnabled(a),
  plugins_set_all_disabled: (a) => miscCommands.pluginsSetAllDisabled(a),
  plugins_install: (a) => miscCommands.pluginsInstall(a),
  plugins_uninstall: (a) => miscCommands.pluginsUninstall(a),
});

// The loader runs before the first command resolves; also run init eagerly
// so prefs-side effects (theme) apply immediately.
init();

export { prefs };
