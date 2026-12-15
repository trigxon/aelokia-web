/** 15-band parametric EQ definitions (ISO 2/3-octave graphic EQ centers). */

export const EQ_BANDS = [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000];

export const EQ_FREQ_LABELS = ['25', '40', '63', '100', '160', '250', '400', '630', '1k', '1.6k', '2.5k', '4k', '6.3k', '10k', '16k'];

/** Q ≈ 1.41 gives smooth overlap between neighbouring bands. */
export const EQ_Q = 1.41;

export const EQ_MIN_DB = -12;
export const EQ_MAX_DB = 12;

/** Gain arrays are in dB, one entry per band, flat = all zeros. */
export const EQ_PRESETS: Record<string, number[]> = {
	Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
	'Bass Boost': [7, 6, 5, 4, 3, 1, 0, 0, 0, 0, 0, 0, 0, 1, 2],
	'Deep Bass': [10, 9, 7, 5, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
	'Treble Boost': [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8],
	Vocal: [-2, -1, 0, 2, 4, 5, 4, 3, 2, 1, 0, -1, -2, -2, -2],
	Rock: [5, 4, 3, 1, -1, -1, 0, 1, 2, 3, 4, 4, 5, 5, 5],
	Pop: [-1, 0, 1, 3, 4, 4, 3, 1, 0, -1, -1, 0, 1, 2, 2],
	Jazz: [3, 2, 1, 2, -1, -1, 0, 1, 2, 2, 3, 3, 3, 3, 3],
	Classical: [4, 3, 2, 1, 0, 0, 0, 0, 0, 0, -1, -1, 0, 2, 3],
	Electronic: [6, 5, 3, 1, 0, -2, 0, 1, 0, -1, 0, 1, 3, 4, 5],
	'Hip-Hop': [7, 6, 4, 2, 1, 0, -1, 0, 1, 1, 2, 3, 3, 2, 1],
	Acoustic: [4, 3, 2, 2, 1, 1, 2, 3, 3, 2, 2, 1, 1, 2, 2],
	'Late Night': [3, 2, 1, 0, 1, 2, 2, 1, 0, 0, -1, -2, -3, -4, -5],
	Loudness: [7, 6, 4, 2, 0, 0, -1, -1, 0, 0, 2, 4, 6, 7, 7]
};

export function flatGains(): number[] {
	return new Array(EQ_BANDS.length).fill(0);
}

export function isFlat(gains: number[]): boolean {
	return gains.every((g) => Math.abs(g) < 0.01);
}
