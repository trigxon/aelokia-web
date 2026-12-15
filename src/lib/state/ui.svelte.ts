/** Global UI panel state (now-playing overlay, queue panel). */
class UiState {
	nowPlayingOpen = $state(false);
	queueOpen = $state(false);
}

export const ui = new UiState();
