import adapter from '@sveltejs/adapter-vercel';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
        preprocess: vitePreprocess(),
        kit: {
                adapter: adapter({
                        // Explicit runtime so builds also work on Node > 22 machines.
                        runtime: 'nodejs22.x'
                })
        }
};

export default config;
