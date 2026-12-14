// @ts-check
const { defineConfig, devices } = require('@playwright/test');

/**
 * E2E テストでページを配信するポート。scripts/serve.sh の既定（8000）と重ならない番号にして、
 * 普段使いのサーバーを起動したままでもテストできるようにする。
 */
const E2E_SERVER_PORT = 8790;

module.exports = defineConfig({
    testDir: 'tests/e2e',
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    reporter: 'list',
    use: {
        baseURL: `http://127.0.0.1:${E2E_SERVER_PORT}/`,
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
    ],
    webServer: {
        command: `python3 -m http.server ${E2E_SERVER_PORT} --bind 127.0.0.1`,
        url: `http://127.0.0.1:${E2E_SERVER_PORT}/index.html`,
        reuseExistingServer: false
    }
});
