import { defineConfig } from "@playwright/test";
import base from "./playwright.config.js";

export default defineConfig(base,{testDir:"./test/browser-performance",workers:1,retries:0});
