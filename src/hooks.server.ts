import type { ServerInit } from '@sveltejs/kit';
import { captureNativeFetch } from '$lib/server/native-fetch';

export const init: ServerInit = () => {
  captureNativeFetch();
};
