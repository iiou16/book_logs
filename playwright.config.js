// @ts-check
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
    testDir: 'tests/e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: 'list',
    use: {
        // アプリを開くアドレスは、テストごとに起動するサーバー（tests/e2e/app-test.js）が決める
        trace: 'retain-on-failure'
    },
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                launchOptions: {
                    // GPU を Linux 側に渡す WSL などでは、Chromium が GPU で描こうとして描画のコマが進まなくなり、
                    // Playwright のクリック前の安定確認が待ち続けて時間切れになる。
                    // テストは操作と保存された状態を確かめるもので見た目は比べないため、どの環境でも GPU を使わない
                    args: ['--use-gl=disabled']
                }
            }
        }
    ]
});
