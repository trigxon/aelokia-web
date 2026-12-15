/** Shared data models for AELOKIA. */

export interface ArtistSummary {
	id: string;
	handle: string;
	name: string;
	verified: boolean;
	avatar: string | null;
}

export interface Artwork {
	sm: string;
	md: string;
	lg: string;
}

export interface Track {
	id: string;
	title: string;
	artist: ArtistSummary;
	duration: number;
	genre: string | null;
	mood: string | null;
	artwork: Artwork | null;
	playCount: number;
	favCount: number;
	repostCount: number;
	releaseDate: string | null;
	bpm: number | null;
	albumName: string | null;
	originalTitle: string | null;
	originalArtist: string | null;
	permalink: string | null;
}

export interface Artist extends ArtistSummary {
	followers: number;
	trackCount: number;
	playlistCount: number;
	cover: string | null;
	bio: string | null;
	location: string | null;
	website: string | null;
	twitter: string | null;
	instagram: string | null;
	tiktok: string | null;
}

export interface Playlist {
	id: string;
	name: string;
	ownerName: string;
	ownerHandle: string | null;
	ownerAvatar: string | null;
	artwork: Artwork | null;
	trackCount: number;
	isAlbum: boolean;
	description: string | null;
	favCount: number;
	repostCount: number;
	playCount: number;
	tracks: Track[] | null;
}

/** A user-created playlist stored locally in IndexedDB. */
export interface LocalPlaylist {
	id: string;
	name: string;
	createdAt: number;
	updatedAt: number;
	tracks: Track[];
}

export interface HistoryEntry {
	key: string;
	track: Track;
	playedAt: number;
}

export interface LrcLine {
	time: number;
	text: string;
}

export interface Lyrics {
	synced: boolean;
	lines: LrcLine[];
	plain: string | null;
	/** Human readable source label, e.g. "LRCLIB". */
	source: string;
}

export type RepeatMode = 'off' | 'all' | 'one';

export interface SleepTimer {
	kind: 'minutes' | 'track';
	minutes: number;
	endsAt: number;
}

export interface Toast {
	id: number;
	message: string;
	kind?: 'info' | 'success' | 'error';
}
