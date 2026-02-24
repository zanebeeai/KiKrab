import { defineConfig } from "tsup"
import { solidPlugin } from "esbuild-plugin-solid"

export default defineConfig({
  entry: {
    bin: "kikrab/src/cli/bin_node.ts",
    bin_bun: "kikrab/src/cli/bin_bun.ts",
  },
  format: ["esm"],
  target: "node18",
  sourcemap: true,
  clean: true,
  dts: false,
  splitting: false,
  // Mark OpenTUI/Solid as external — they use bun:ffi and must not be
  // inlined into the Node-safe bundle.  bin_bun.js will resolve them
  // at runtime from node_modules when executed by Bun.
  external: ["@opentui/core", "@opentui/solid", "solid-js"],
  esbuildPlugins: [
    solidPlugin({
      solid: {
        // Must match @opentui/solid's Bun preload settings:
        // use the OpenTUI universal renderer, not solid-js/web DOM renderer.
        moduleName: "@opentui/solid",
        generate: "universal",
      },
    }),
  ],
  banner: {
    js: "#!/usr/bin/env node",
  },
})
