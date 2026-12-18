import { expect, test } from '@playwright/test';

test.describe('ParkLink Smoke & UI-Mock Verification', () => {
  test('renders setup banner transparently without fake backend fallback', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText(/ParkLink/i).first()).toBeVisible();
    // When unconfigured in local CI, Backend Connection Required banner must appear explicitly
    await expect(
      page.getByText(/Backend Connection Required|Demonstration dataset/i).first()
    ).toBeVisible();
  });

  test('IoT demo page displays mandatory mock banner and makes zero backend/device calls', async ({ page }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:4173') && !url.startsWith('data:')) {
        externalRequests.push(url);
      }
    });

    await page.goto('/authority/iot-preview');
    await expect(page.getByText(/Demo UI — integration not connected/i).first()).toBeVisible();
    await page.getByRole('button', { name: /Add Device \(Mock Wizard\)/i }).click();
    await page.getByPlaceholder(/Lane Sensor Concept C/i).fill('Playwright Mock Camera');
    await page
      .getByPlaceholder(/mqtt:\/\/example-invalid\.local\/demo-topic/i)
      .fill('rtsp://example-invalid.local/mock');
    await page.getByRole('button', { name: /Add to Local Mock List/i }).click();
    await expect(page.getByText('Playwright Mock Camera')).toBeVisible();

    expect(externalRequests).toEqual([]);
  });
});
