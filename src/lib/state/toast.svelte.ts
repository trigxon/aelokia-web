import type { Toast } from '$lib/types';

class ToastStore {
	list = $state<Toast[]>([]);
	private nextId = 1;

	push(message: string, kind: Toast['kind'] = 'info') {
		const id = this.nextId++;
		this.list = [...this.list, { id, message, kind }];
		setTimeout(() => this.dismiss(id), 3400);
	}

	dismiss(id: number) {
		this.list = this.list.filter((t) => t.id !== id);
	}
}

export const toasts = new ToastStore();
