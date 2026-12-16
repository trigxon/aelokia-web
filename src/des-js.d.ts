/**
 * Minimal ambient typings for des.js (pure-JS DES used to decrypt
 * JioSaavn media URLs — the same scheme the desktop app implements in Rust).
 */
declare module 'des.js' {
	interface CipherOptions {
		type: 'encrypt' | 'decrypt';
		key: Buffer | Uint8Array;
	}

	class CipherBase {
		constructor(options: CipherOptions);
		update(data: Buffer | Uint8Array): Uint8Array;
		final(): Uint8Array;
	}

	export class DES extends CipherBase {
		constructor(options: CipherOptions);
	}

	export class EDE extends CipherBase {
		constructor(options: CipherOptions);
	}

	export class CBC {
		constructor(options: CipherOptions & { iv?: Buffer | Uint8Array });
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		create(...args: any[]): { update(d: Buffer | Uint8Array): Uint8Array; final(): Uint8Array };
	}
}
