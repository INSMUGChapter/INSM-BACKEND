import esbuild from "esbuild";

const isProduction = process.env.NODE_ENV === "production";

async function build() {
    try {
        const context = await esbuild.context({
            entryPoints: ["server.js"],
            platform: "node",
            bundle: true,
            // Keep node_modules (Prisma's engine, etc.) out of the bundle
            packages: "external",
            outdir: "dist",
            sourcemap: true,
            minify: isProduction,
            target: "node18",
            // ES modules, matching "type": "module" (the code uses import.meta.url)
            format: "esm",
            logLevel: "info",
        });

        if (isProduction) {
            await context.rebuild();
            context.dispose();
            console.log("✨ Build succeeded & disposed the context.");
        } else {
            await context.watch();
            console.log("✨ Build succeeded & watching the files.");
        }
    } catch (error) {
        console.error("Build: failed", error);
        process.exit(1);
    }
}

build();
