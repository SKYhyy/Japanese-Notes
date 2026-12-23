import { mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
const baseUrl = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173/'
const outputDir = '.taste-skill/look'
mkdirSync(outputDir, { recursive: true })

const browser = await chromium.launch({
  executablePath: edge,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
})

const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
  deviceScaleFactor: 1,
  permissions: ['clipboard-read', 'clipboard-write'],
})

const aiBodies = []
let balanceRequests = 0
await context.route('https://api.deepseek.com/user/balance', async (route) => {
  const request = route.request()
  const origin = request.headers()['origin'] ?? baseUrl.replace(/\/$/, '')
  const corsHeaders = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization',
    'access-control-allow-methods': 'GET, OPTIONS',
  }
  if (request.method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: corsHeaders })
    return
  }
  balanceRequests += 1
  await route.fulfill({
    status: 200,
    headers: { ...corsHeaders, 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify({
      is_available: true,
      balance_infos: [
        {
          currency: 'CNY',
          total_balance: '88.88',
          granted_balance: '8.88',
          topped_up_balance: '80.00',
        },
      ],
    }),
  })
})

await context.route('https://api.deepseek.com/chat/completions', async (route) => {
  const request = route.request()
  const origin = request.headers()['origin'] ?? baseUrl.replace(/\/$/, '')
  const corsHeaders = {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization,content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
  }
  if (request.method() === 'OPTIONS') {
    await route.fulfill({ status: 204, headers: corsHeaders })
    return
  }

  const body = JSON.parse(request.postData() ?? '{}')
  aiBodies.push(body)
  const system = body.messages?.[0]?.content ?? ''
  const user = body.messages?.[1]?.content ?? ''
  const lastUser = body.messages?.at(-1)?.content ?? ''
  let content = '这是模拟的日语讲解。'

  if (system.includes('检索规划器')) {
    const command = lastUser.split('\n本机直接匹配')[0] ?? lastUser
    content = JSON.stringify({
      mode: command.includes('删除') || command.includes('添加') ? 'edit' : 'answer',
      lists: command.includes('明るい')
        ? ['adjective']
        : command.includes('删除')
          ? ['verb']
          : ['verb', 'noun', 'adjective', 'number', 'other', 'pattern'],
      verbClasses: [],
      transitivity: [],
      adjectiveClasses: [],
      terms:
        command.includes('明るい')
          ? ['明るい']
          : command.includes('删除')
            ? ['片付ける']
            : ['__browser_mock__'],
      match: 'any',
      scanAll: false,
    })
  } else if (system.includes('个人日语词库的 AI 辅助助手')) {
    const command = lastUser.split('\n\n本批词条')[0].replace('用户请求：', '')
    const dataText = lastUser.match(/本批词条（\d+\/\d+）：\n([\s\S]+)$/)?.[1] ?? '[]'
    const snapshot = JSON.parse(dataText)
    if (command.includes('删除')) {
      const target = snapshot.find((entry) => entry.headword === '片付ける')
      content = JSON.stringify({
        answer: '',
        operations: [
          { type: 'delete', id: target.id, reason: '按用户指令删除测试条目' },
        ],
      })
    } else if (command.includes('明るい')) {
      const target = snapshot.find((entry) => entry.headword === '明るい')
      const after = { ...target }
      delete after.id
      after.meaning = after.meaning.includes('清晰') ? after.meaning : `${after.meaning}/清晰`
      content = JSON.stringify({
        answer: '',
        operations: [
          {
            type: 'update',
            id: target.id,
            after,
            reason: '补充中文释义',
          },
        ],
      })
    } else {
      content = JSON.stringify({ answer: '这是模拟的词库回答。', operations: [] })
    }
  } else if (system.includes('你是一位严谨的日语家教')) {
    content =
      '## 结构分析\n\n- **名词 + 助词**\n- 语法：这里使用固定搭配。\n\n| 部分 | 作用 |\n| --- | --- |\n| ここの机 | “这里的桌子”。ここ＋の修饰机 |\n| は | 提示主题。这里的主题在逻辑上是动词使う的宾语 |\n\n> 把行李装进包里。'
  } else if (system.includes('根据原始语料及已有问答')) {
    content = JSON.stringify({
      candidates: [
        {
          kind: 'pattern',
          headword: '…をお勧め',
          secondaryForms: ['薦めします'],
          meaning: '向您推荐...',
        },
        {
          kind: 'word',
          categories: ['verb'],
          headword: '詰める',
          secondaryForms: ['つめる'],
          meaning: '塞/装',
          verbClass: '一段',
          transitivity: '他',
        },
      ],
    })
  } else if (system.includes('用户输入的是一个需要归入单词库的词')) {
    content = JSON.stringify({
      draft: {
        kind: 'word',
        categories: ['noun'],
        headword: '検証名詞',
        secondaryForms: ['けんしょうめいし'],
        meaning: '测试名词',
      },
    })
  } else if (system.includes('你是词库编辑助手')) {
    const snapshotText =
      user
        .split('当前词库：\n')[1]
        ?.split('\n\n指令中直接匹配到的词条')[0]
        ?.split('\n\n用户指令：')[0] ?? '[]'
    const snapshot = JSON.parse(snapshotText)
    const command = user.split('用户指令：\n')[1]?.split('\n\n请只返回')[0] ?? ''
    if (command.includes('删除')) {
      const target = snapshot.find((entry) => entry.headword === '片付ける')
      content = JSON.stringify({
        operations: [
          { type: 'delete', id: target.id, reason: '按用户指令删除测试条目' },
        ],
      })
    } else if (command.includes('明るい')) {
      const target = snapshot.find((entry) => entry.headword === '明るい')
      const after = { ...target }
      delete after.id
      after.meaning = after.meaning.includes('清晰') ? after.meaning : `${after.meaning}/清晰`
      content = JSON.stringify({
        actions: [
          {
            action: 'edit',
            targetId: target.id,
            changes: { meaning: after.meaning },
            reason: null,
          },
        ],
      })
    }
  }

  await route.fulfill({
    status: 200,
    headers: {
      ...corsHeaders,
      'content-type': 'application/json; charset=utf-8',
    },
    body: JSON.stringify({
      choices: [{ message: { content, reasoning_content: 'hidden test reasoning' } }],
    }),
  })
})

const page = await context.newPage()
const cdp = await context.newCDPSession(page)
const browserErrors = []
page.on('pageerror', (error) => browserErrors.push(`pageerror: ${error.message}`))
page.on('console', (message) => {
  if (message.type() === 'error') browserErrors.push(`console: ${message.text()}`)
})
async function expectNoPlaceholder(locator, label) {
  if ((await locator.getAttribute('placeholder')) !== null) {
    throw new Error(`${label} should not have a placeholder`)
  }
}
async function expectStarStyle(locator, color, fill) {
  await locator.page().waitForTimeout(220)
  const style = await locator.evaluate((element) => ({
    color: getComputedStyle(element).color,
    fill: element.querySelector('svg')?.getAttribute('fill'),
  }))
  if (style.color !== color || style.fill !== fill) {
    throw new Error(`Unexpected star style: ${JSON.stringify(style)}`)
  }
}

await page.goto(baseUrl, { waitUntil: 'networkidle' })
await page.getByRole('heading', { name: '词库' }).waitFor()
const faviconHref = await page.locator('link[rel="icon"]').getAttribute('href')
if (!faviconHref?.includes('favicon-bookmark.svg')) {
  throw new Error(`Unexpected favicon URL: ${faviconHref}`)
}
if ((await page.getByText('个人日语资料库').count()) !== 0) {
  throw new Error('Library eyebrow copy should be removed')
}
if ((await page.getByText(/本地词库 · 离线可用|当前离线 · 本地功能可用/).count()) !== 0) {
  throw new Error('Header offline copy should be removed')
}
if ((await page.getByLabel('搜索全部词条').getAttribute('placeholder')) === null) {
  throw new Error('Global search placeholder should remain')
}
await page.evaluate(() => {
  const event = new Event('beforeinstallprompt')
  event.prompt = async () => {}
  event.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' })
  window.dispatchEvent(event)
})
const installButton = page.getByRole('button', { name: '安装应用到设备' })
await installButton.waitFor()
await installButton.click()
await installButton.waitFor({ state: 'detached' })

const expectedListOrder = ['動詞', '名詞', '形容詞', '数詞', '他', '文型']
const listOrder = await page.locator('.list-row strong').allTextContents()
if (JSON.stringify(listOrder) !== JSON.stringify(expectedListOrder)) {
  throw new Error(`Unexpected library list order: ${JSON.stringify(listOrder)}`)
}
const listCounts = (await page.locator('.list-row .list-count').allTextContents()).map(Number)
if (JSON.stringify(listCounts) !== JSON.stringify([437, 1300, 155, 83, 163, 121])) {
  throw new Error(`Unexpected bundled list counts: ${JSON.stringify(listCounts)}`)
}
if ((await page.locator('.stat-total strong').innerText()) !== '2259') {
  throw new Error('Bundled vocabulary total is incorrect')
}
if (
  JSON.stringify(await page.locator('.stat-breakdown strong').allTextContents()) !==
  JSON.stringify(['2138', '121'])
) {
  throw new Error('Bundled word/pattern totals are incorrect')
}
await page.screenshot({ path: `${outputDir}/home-390.png`, fullPage: true })

await page.getByRole('button', { name: /動詞/ }).click()
await page.getByRole('heading', { name: /動詞/ }).waitFor()
if ((await page.getByLabel('在動詞中搜索').getAttribute('placeholder')) === null) {
  throw new Error('List search placeholder should remain')
}
const firstSeedVerb = await page.locator('.entry-row').first().innerText()
if (!firstSeedVerb.includes('する')) throw new Error('Seeded verb order is incorrect')

const jumpButton = page.getByRole('button', { name: '跳转到列表底部最新条目' })
await jumpButton.waitFor()
await jumpButton.click()
await page.waitForFunction(
  () => window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
  null,
  { timeout: 5000 },
)
const topButton = page.getByRole('button', { name: '回到列表最上方' })
await topButton.waitFor()
await topButton.click()
await page.waitForFunction(() => window.scrollY <= 2, null, { timeout: 5000 })

const dragSource = page.locator('.entry-row').nth(0)
const dragTarget = page.locator('.entry-row').nth(1)
const sourceBox = await dragSource.boundingBox()
const targetBox = await dragTarget.boundingBox()
if (!sourceBox || !targetBox) throw new Error('Reorder rows were not measurable')
const dragX = sourceBox.x + sourceBox.width / 2
const dragStartY = sourceBox.y + sourceBox.height / 2
const dragEndY = targetBox.y + targetBox.height / 2
await cdp.send('Input.dispatchTouchEvent', {
  type: 'touchStart',
  touchPoints: [{ x: dragX, y: dragStartY, id: 1 }],
})
await page.waitForTimeout(520)
await page.locator('.entry-row.is-dragging').waitFor()
for (let step = 1; step <= 8; step += 1) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      {
        x: dragX,
        y: dragStartY + ((dragEndY - dragStartY) * step) / 8,
        id: 1,
      },
    ],
  })
  await page.waitForTimeout(25)
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
await page.waitForFunction(() =>
  document
    .querySelector('.library-detail .entry-row .entry-headword')
    ?.textContent?.includes('来る'),
)
await page.locator('.entry-row.is-dragging').waitFor({ state: 'detached' })
await page.locator('.entry-row.is-drop-target').waitFor({ state: 'detached' })
await page.waitForTimeout(180)
await page.screenshot({ path: `${outputDir}/reorder-390.png`, fullPage: false })

await page.reload({ waitUntil: 'domcontentloaded' })
await page.getByRole('heading', { name: '词库' }).waitFor()
await page.getByRole('button', { name: /動詞/ }).click()
const firstVerb = await page.locator('.library-detail .entry-row').first().innerText()
const secondVerb = await page.locator('.library-detail .entry-row').nth(1).innerText()
if (!firstVerb.includes('来る') || !secondVerb.includes('する')) {
  throw new Error('Long-press order did not persist')
}
await page.getByRole('button', { name: '不太熟：来る' }).click()
const unfamiliarStar = page.getByRole('button', { name: '不熟：来る' })
await unfamiliarStar.waitFor()
await expectStarStyle(unfamiliarStar, 'rgb(229, 133, 97)', 'currentColor')
await page.reload({ waitUntil: 'domcontentloaded' })
await page.getByRole('heading', { name: '词库' }).waitFor()
await page.getByRole('button', { name: /動詞/ }).click()
await unfamiliarStar.waitFor()
await unfamiliarStar.click()
const somewhatStar = page.getByRole('button', { name: '不太熟：来る' })
await somewhatStar.waitFor()
await expectStarStyle(somewhatStar, 'rgb(237, 147, 111)', 'rgba(216, 117, 80, 0.34)')
await somewhatStar.click()
const familiarStar = page.getByRole('button', { name: '熟悉：来る' })
await familiarStar.waitFor()
await expectStarStyle(familiarStar, 'rgb(115, 123, 117)', 'none')
await familiarStar.click()
await page.getByRole('button', { name: '不太熟：来る' }).click()
await page.getByRole('button', { name: '返回词库' }).click()

await page.getByRole('button', { name: /数詞/ }).click()
if ((await page.locator('.title-count').innerText()) !== '83') {
  throw new Error('Number list seed count is incorrect')
}
await page.locator('.entry-row').filter({ hasText: '四時(間)' }).waitFor()
await page.screenshot({ path: `${outputDir}/number-list-390.png`, fullPage: false })
await cdp.send('Input.dispatchTouchEvent', {
  type: 'touchStart',
  touchPoints: [{ x: 36, y: 420, id: 2 }],
})
for (let step = 1; step <= 6; step += 1) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ x: 36 + step * 24, y: 420, id: 2 }],
  })
  await page.waitForTimeout(20)
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
await page.getByRole('heading', { name: '词库' }).waitFor()

await page.getByRole('button', { name: /文型/ }).click()
const wholePattern = page.locator('.entry-row').filter({
  hasText: '...をお勧め/薦めします',
})
await wholePattern.waitFor()
if ((await wholePattern.locator('.entry-secondary').count()) !== 0) {
  throw new Error('Pattern headword was still split into secondary forms')
}
if (
  (await wholePattern.locator('.entry-headword').innerText()) !==
  '...をお勧め/薦めします'
) {
  throw new Error('Pattern headword did not keep the entire token')
}
await page.evaluate(() => window.history.back())
await page.getByRole('heading', { name: '词库' }).waitFor()

await page.getByRole('button', { name: /^他/ }).click()
await page.getByRole('button', { name: '添加' }).click()
await expectNoPlaceholder(page.getByLabel('条目名'), 'Entry headword')
await expectNoPlaceholder(page.getByLabel('备用写法或读音'), 'Entry secondary forms')
await expectNoPlaceholder(page.getByLabel('中文释义'), 'Entry meaning')
await page.getByLabel('条目名').fill('検証用表現')
await page.getByLabel('备用写法或读音').fill('けんしょうようひょうげん')
await page.getByLabel('中文释义').fill('浏览器测试')
await page.getByRole('button', { name: '保存条目' }).click()
const manualRow = page.locator('.entry-row').filter({ hasText: '検証用表現' })
await manualRow.waitFor()
await manualRow.click()
await page.getByLabel('中文释义').fill('浏览器测试已修改')
await page.getByRole('button', { name: '保存条目' }).click()
await page.locator('.entry-row').filter({ hasText: '浏览器测试已修改' }).waitFor()
await page.locator('.entry-row').filter({ hasText: '検証用表現' }).click()
await page.getByRole('button', { name: '删除', exact: true }).click()
await page.getByRole('button', { name: '确认删除' }).click()
await page.locator('.entry-row').filter({ hasText: '検証用表現' }).waitFor({ state: 'detached' })
await page.getByRole('button', { name: '返回词库' }).click()

if ((await page.locator('.stat-total strong').innerText()) !== '2259') {
  throw new Error('Manual CRUD left the seeded library count changed')
}
await page.getByLabel('搜索全部词条').fill('かたづける')
await page.locator('.entry-main').filter({ hasText: '片付ける' }).waitFor()
await page.getByLabel('搜索全部词条').fill('')

const bottomTabs = await page.locator('.bottom-nav button span').allTextContents()
if (JSON.stringify(bottomTabs) !== JSON.stringify(['词库', '复习', '待整理', 'AI 辅助'])) {
  throw new Error(`Unexpected bottom navigation: ${JSON.stringify(bottomTabs)}`)
}
await page.getByRole('button', { name: '复习', exact: true }).click()
await page.getByRole('heading', { name: '复习' }).waitFor()
const flashcard = page.locator('.flashcard')
await flashcard.waitFor()
const scopeStats = await page.locator('.review-stats dd').allTextContents()
if (JSON.stringify(scopeStats) !== JSON.stringify(['2259', '2259', '0', '0'])) {
  throw new Error(`Initial review scope stats are incorrect: ${JSON.stringify(scopeStats)}`)
}
const flashcardCategory = await flashcard.locator('.flashcard-list-label').innerText()
if (!['動詞', '名詞', '形容詞', '数詞', '他', '文型'].includes(flashcardCategory)) {
  throw new Error(`Unexpected flashcard category: ${flashcardCategory}`)
}
const promptBeforeReveal = await flashcard.innerText()
await flashcard.click()
await page.locator('.flashcard.is-revealed').waitFor()
if ((await flashcard.innerText()) === promptBeforeReveal) {
  throw new Error('Tapping the flashcard did not toggle its answer')
}
await flashcard.click()
await page.locator('.flashcard.is-revealed').waitFor({ state: 'detached' })
const cardBox = await flashcard.boundingBox()
if (!cardBox) throw new Error('Flashcard was not measurable')
await cdp.send('Input.dispatchTouchEvent', {
  type: 'touchStart',
  touchPoints: [{ x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2, id: 4 }],
})
for (let step = 1; step <= 5; step += 1) {
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [
      {
        x: cardBox.x + cardBox.width / 2 + (150 * step) / 5,
        y: cardBox.y + cardBox.height / 2,
        id: 4,
      },
    ],
  })
}
await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
await page.waitForTimeout(260)
await page.waitForFunction(
  () => document.querySelectorAll('.review-stats dd')[1]?.textContent === '2258',
)
await page.getByRole('button', { name: '复习范围' }).click()
const reviewDialog = page.getByRole('dialog', { name: '复习范围' })
const ratioInputs = reviewDialog.locator('.tuning-row').nth(0).locator('input')
const intervalInputs = reviewDialog.locator('.tuning-row').nth(1).locator('input')
if (
  JSON.stringify(await ratioInputs.evaluateAll((inputs) => inputs.map((input) => input.value))) !==
    JSON.stringify(['50', '20', '1']) ||
  JSON.stringify(
    await intervalInputs.evaluateAll((inputs) => inputs.map((input) => input.value)),
  ) !== JSON.stringify(['200', '10', '20'])
) {
  throw new Error('Default review tuning values are incorrect')
}
await intervalInputs.nth(0).fill('501')
await reviewDialog.getByText('冷却张数不能超过 500').waitFor()
await intervalInputs.nth(0).fill('200')
await reviewDialog.getByText('冷却张数不能超过 500').waitFor({ state: 'detached' })
const directionOption = reviewDialog.locator('.direction-switch label').filter({ hasText: '日 → 中' })
await directionOption.click()
await page.waitForTimeout(250)
if (!(await directionOption.locator('input').isChecked())) {
  const diagnostic = await reviewDialog.evaluate((dialog) => ({
    inputs: [...dialog.querySelectorAll('.direction-switch input')].map((input) => ({
      checked: input.checked,
      disabled: input.disabled,
    })),
    errors: [...dialog.querySelectorAll('.form-error')].map((node) => node.textContent),
    tuning: [...dialog.querySelectorAll('.tuning-row input')].map((input) => input.value),
  }))
  throw new Error(`Review direction change was not saved: ${JSON.stringify(diagnostic)}`)
}
const familiarOption = reviewDialog.locator('.scope-option').filter({ hasText: /^熟悉$/ })
await familiarOption.click()
await page.waitForFunction(
  () =>
    ![...document.querySelectorAll('.scope-option')].find(
      (label) => label.textContent?.trim() === '熟悉',
    )?.querySelector('input')?.checked,
)
await familiarOption.click()
await page.waitForFunction(
  () =>
    [...document.querySelectorAll('.scope-option')].find(
      (label) => label.textContent?.trim() === '熟悉',
    )?.querySelector('input')?.checked,
)
await reviewDialog.getByRole('button', { name: '关闭' }).click()
await page.screenshot({ path: `${outputDir}/review-390.png`, fullPage: false })
if ((await page.locator('.bottom-nav button span').allTextContents()).length !== 4) {
  throw new Error('Review navigation lost a bottom tab')
}

await page.getByRole('button', { name: /待整理/ }).click()
if ((await page.getByText('先收下来，稍后慢慢整理').count()) !== 0) {
  throw new Error('Waiting eyebrow copy should be removed')
}
if ((await page.getByText('加入队列后可随时向 AI 提问。').count()) !== 0) {
  throw new Error('Waiting capture helper copy should be removed')
}
await expectNoPlaceholder(page.getByLabel('添加语料'), 'Waiting capture')
await page.getByLabel('添加语料').fill('鞄に荷物を詰める')
await page.getByRole('button', { name: '加入队列' }).click()
await page.getByRole('button', { name: /鞄に荷物を詰める/ }).click()
await page.getByRole('heading', { name: '处理原始语料' }).waitFor()
if ((await page.getByText('先理解，再整理').count()) !== 0) {
  throw new Error('Waiting empty-chat hint should be removed')
}
await expectNoPlaceholder(page.getByLabel('向 AI 提问'), 'AI chat question')
await page.screenshot({ path: `${outputDir}/waiting-390.png`, fullPage: true })
await page.getByRole('button', { name: '关闭' }).click()
await page.getByRole('button', { name: /鞄に荷物を詰める/ }).click()
await page.getByRole('button', { name: '不整理' }).click()
await page.getByRole('button', { name: '确认不整理' }).click()
await page.getByRole('tab', { name: /历史/ }).click()
await page.getByText('丢弃于').waitFor()

await page.getByRole('button', { name: /词库/ }).click()
const serviceWorkerActive = await page.evaluate(async () => {
  if (!('serviceWorker' in navigator)) return false
  const registration = await navigator.serviceWorker.ready
  return Boolean(registration.active)
})
if (!serviceWorkerActive) throw new Error('Service worker was not activated')

await context.setOffline(true)
await page.reload({ waitUntil: 'domcontentloaded' })
await page.getByRole('heading', { name: '词库' }).waitFor()
await page.getByRole('button', { name: /動詞/ }).click()
await page.locator('.entry-main').filter({ hasText: '片付ける' }).waitFor()
await page.screenshot({ path: `${outputDir}/offline-detail-390.png`, fullPage: false })
await page.getByRole('button', { name: '返回词库' }).click()
await page.getByRole('button', { name: '复习', exact: true }).click()
await page.locator('.flashcard').waitFor()
await page.locator('.flashcard').click()
await page.locator('.flashcard.is-revealed').waitFor()
await page.evaluate(() => window.dispatchEvent(new Event('offline')))
await page.getByRole('button', { name: 'AI 辅助' }).click()
if (!(await page.getByRole('button', { name: '发送' }).isDisabled())) {
  throw new Error('Offline AI send button was not disabled')
}
await context.setOffline(false)
await page.evaluate(() => window.dispatchEvent(new Event('online')))

await page.getByRole('button', { name: '打开设置与备份' }).click()
const apiKeyInput = page.getByLabel('DeepSeek API Key')
if ((await apiKeyInput.getAttribute('type')) !== 'text') {
  throw new Error('API key input must not be recognized as a password field')
}
await expectNoPlaceholder(apiKeyInput, 'DeepSeek API key')
const textSecurity = await apiKeyInput.evaluate((element) =>
  getComputedStyle(element).getPropertyValue('-webkit-text-security'),
)
if (textSecurity.trim() !== 'disc') {
  throw new Error(`API key input is not visually masked: ${textSecurity}`)
}
await apiKeyInput.fill('sk-browser-test')
await page.getByRole('button', { name: '保存密钥' }).click()
await page.getByText('API Key 已保存在此设备。').waitFor()
await page.getByRole('button', { name: '关闭' }).click()
await page.getByText('¥88.88').waitFor()
if (balanceRequests < 1) throw new Error('DeepSeek balance endpoint was not requested')
if (
  (await page.getByText('DeepSeek V4.1 Flash · 推理强度：中等').count()) !== 0 ||
  (await page.getByLabel('输入问题或词库指令').count()) !== 1
) {
  throw new Error('AI heading or command label is incorrect')
}
if (
  (await page.getByText('AI 只提出草案；你确认前不会改动任何条目。').count()) !== 0 ||
  (await page.getByText('先让 AI 读懂整座词库').count()) !== 0 ||
  (await page.getByText(/每分钟自动刷新/).count()) !== 0
) {
  throw new Error('Removed AI helper copy is still visible')
}
await expectNoPlaceholder(page.getByLabel('输入问题或词库指令'), 'AI assistant command')

await page.getByRole('button', { name: /待整理/ }).click()
await page.getByLabel('添加语料').fill('片付ける')
await page.getByRole('button', { name: '加入队列' }).click()
await page.getByRole('button', { name: /片付ける/ }).click()
await page.getByRole('button', { name: /默认分析/ }).click()
await page.locator('.message-markdown h2').filter({ hasText: '结构分析' }).waitFor()
await page.locator('.message-markdown strong').filter({ hasText: '名词 + 助词' }).waitFor()
await page.locator('.message-markdown blockquote').waitFor()
const markdownTable = page.locator('.message-markdown table')
await markdownTable.waitFor()
if (
  JSON.stringify(await markdownTable.locator('th').allTextContents()) !==
  JSON.stringify(['部分', '作用'])
) {
  throw new Error('Markdown table headers were not rendered')
}
await markdownTable.locator('td').filter({ hasText: 'ここの机' }).waitFor()
const markdownFont = await page.locator('.message-markdown').evaluate((element) =>
  getComputedStyle(element).fontFamily,
)
if (!markdownFont.includes('Microsoft YaHei')) {
  throw new Error(`Chinese font was not applied to Markdown answers: ${markdownFont}`)
}
await page.screenshot({ path: `${outputDir}/markdown-390.png`, fullPage: false })
await page.getByRole('button', { name: '整理这条' }).click()
await page.getByRole('heading', { name: '确认候选条目' }).waitFor()
const normalizedPatternCandidate = page.locator('.candidate-card').filter({
  hasText: '...をお勧め/薦めします',
})
await normalizedPatternCandidate.waitFor()
if ((await normalizedPatternCandidate.locator('.entry-secondary').count()) !== 0) {
  throw new Error('AI pattern candidate was split into secondary forms')
}
await page.screenshot({ path: `${outputDir}/candidates-390.png`, fullPage: true })
const duplicateCandidate = page
  .locator('.candidate-card')
  .filter({ hasText: '詰める' })
  .getByRole('checkbox')
await duplicateCandidate.uncheck()
await page.getByRole('button', { name: '加入词库（1）' }).click()
await page.getByRole('heading', { name: '确认候选条目' }).waitFor({ state: 'detached' })

await page.getByLabel('添加语料').fill('手動テスト文型')
await page.getByRole('button', { name: '加入队列' }).click()
await page.locator('.queue-row').filter({ hasText: '手動テスト文型' }).click()
await page.getByRole('button', { name: '手动整理' }).click()
await page.getByRole('heading', { name: '确认候选条目' }).waitFor()
await page.getByLabel('条目名').fill('手動テスト文型')
await page.getByLabel('中文释义').fill('手动整理测试')
await page.getByRole('button', { name: '完成修改' }).click()
await page.locator('.candidate-card').filter({ hasText: '手動テスト文型' }).waitFor()
await page.getByRole('button', { name: '添加候选项' }).click()
await page.getByLabel('条目名').fill('手動テスト二')
await page.getByLabel('中文释义').fill('第二个手动候选')
await page.getByRole('button', { name: '完成修改' }).click()
await page.locator('.candidate-card').filter({ hasText: '手動テスト二' }).waitFor()
await page.getByRole('button', { name: '加入词库（2）' }).click()
await page.getByRole('heading', { name: '确认候选条目' }).waitFor({ state: 'detached' })

await page.getByRole('button', { name: /词库/ }).click()
await page.getByRole('button', { name: /名詞/ }).click()
await page.getByRole('button', { name: '添加' }).click()
await page.getByLabel('条目名').fill('検証名詞')
await page.getByRole('button', { name: 'AI 识别并填入' }).click()
await page.getByText('AI 已填入草稿，请检查或修改后保存。').waitFor()
if ((await page.getByLabel('备用写法或读音').inputValue()) !== 'けんしょうめいし') {
  throw new Error('AI word recognition did not populate the form')
}
await page.getByRole('button', { name: '保存条目' }).click()
await page.locator('.entry-row').filter({ hasText: '検証名詞' }).waitFor()
await page.getByRole('button', { name: '返回词库' }).click()

await page.getByRole('button', { name: 'AI 辅助' }).click()
await page.getByLabel('输入问题或词库指令').fill('给明るい添加清晰的中文释义')
await page.getByRole('button', { name: '发送' }).click()
await page.locator('.assistant-draft').waitFor()
await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
await page.waitForTimeout(80)
const pinnedState = await page.evaluate(() => {
  const pinned = document.querySelector('.assistant-pinned')
  const rect = pinned?.getBoundingClientRect()
  return {
    scrollY: window.scrollY,
    top: rect?.top,
    position: pinned ? getComputedStyle(pinned).position : '',
    balanceVisible: Boolean(
      document.querySelector('.assistant-pinned .balance-strip')?.getBoundingClientRect().height,
    ),
  }
})
if (
  pinnedState.position !== 'sticky' ||
  !pinnedState.balanceVisible ||
  pinnedState.scrollY < 20 ||
  (pinnedState.top ?? -1) < 60 ||
  (pinnedState.top ?? 999) > 72
) {
  throw new Error(`AI title and balance were not pinned: ${JSON.stringify(pinnedState)}`)
}
await page.locator('.assistant-message.is-assistant').last().click({ button: 'right' })
const copiedAssistant = await page.evaluate(() => navigator.clipboard.readText())
if (!copiedAssistant.includes('修改草案')) {
  throw new Error('Right-click did not copy the assistant message source')
}
await page.screenshot({ path: `${outputDir}/ai-assistant-390.png`, fullPage: true })
await page.getByRole('button', { name: '应用（1）' }).click()
await page.locator('.draft-status').filter({ hasText: '已应用 1 项' }).waitFor()
await page.getByRole('button', { name: /词库/ }).click()
await page.getByLabel('搜索全部词条').fill('明るい')
const brightRow = page.locator('.entry-row').filter({ hasText: '明るい' })
await brightRow.waitFor()
if (!(await brightRow.innerText()).includes('清晰')) {
  throw new Error('Natural-language AI update did not reach the library')
}
await page.getByLabel('搜索全部词条').fill('')
await page.getByRole('button', { name: 'AI 辅助' }).click()

await page.getByRole('button', { name: '打开设置与备份' }).click()
const downloadPromise = page.waitForEvent('download')
await page.getByRole('button', { name: '导出备份' }).click()
const download = await downloadPromise
const backupPath = await download.path()
if (!backupPath) throw new Error('Backup download did not produce a file')
const backupBuffer = await readFile(backupPath)
if (backupBuffer.toString('utf8').includes('sk-browser-test')) {
  throw new Error('API key leaked into the backup download')
}
await page.getByRole('button', { name: '关闭' }).click()

await page.getByLabel('输入问题或词库指令').fill('删除片付ける')
await page.getByRole('button', { name: '发送' }).click()
await page.getByRole('button', { name: '检查并删除（1）' }).click()
await page.getByRole('button', { name: '确认删除并应用' }).click()
await page.waitForFunction(
  () =>
    [...document.querySelectorAll('.draft-status')].filter((node) =>
      node.textContent?.includes('已应用 1 项'),
    ).length === 2,
)

await page.getByRole('button', { name: '打开设置与备份' }).click()
await page.locator('input[type="file"]').setInputFiles({
  name: 'japanese-notes-backup-test.json',
  mimeType: 'application/json',
  buffer: backupBuffer,
})
await page.getByRole('button', { name: '确认替换并恢复' }).click()
await page.getByRole('dialog', { name: '设置与备份' }).waitFor({ state: 'hidden' })
await page.getByRole('button', { name: /词库/ }).click()
await page.getByRole('button', { name: /動詞/ }).click()
await page.locator('.entry-main').filter({ hasText: '片付ける' }).waitFor()
await page.getByRole('button', { name: '返回词库' }).click()

await page.getByRole('button', { name: 'AI 辅助' }).click()
await page.getByRole('button', { name: '新会话' }).click()
const newChatDialog = page.getByRole('dialog', { name: '新会话' })
const markdownDownloadPromise = page.waitForEvent('download')
await newChatDialog.getByRole('button', { name: '仅导出 Markdown' }).click()
const markdownDownload = await markdownDownloadPromise
const markdownPath = await markdownDownload.path()
if (!markdownPath) throw new Error('AI conversation Markdown was not downloaded')
const exportedMarkdown = await readFile(markdownPath, 'utf8')
if (
  !exportedMarkdown.includes('# 日本語ノート AI 辅助会话') ||
  !exportedMarkdown.includes('明るい') ||
  exportedMarkdown.includes('sk-browser-test')
) {
  throw new Error('Exported AI conversation Markdown is incorrect')
}
await newChatDialog.getByRole('button', { name: '直接开始' }).click()
await page.waitForFunction(() => document.querySelectorAll('.assistant-message').length === 0)

if (
  !aiBodies.length ||
  aiBodies.some(
    (body) => body.model !== 'deepseek-flash' || body.reasoning_effort !== 'medium',
  )
) {
  throw new Error('Browser AI requests did not use the required model and effort')
}

await page.setViewportSize({ width: 320, height: 720 })
await page.getByRole('button', { name: /词库/ }).click()
const overflow320 = await page.evaluate(
  () => document.documentElement.scrollWidth > window.innerWidth,
)
if (overflow320) throw new Error('Horizontal overflow at 320px')
await page.screenshot({ path: `${outputDir}/home-320.png`, fullPage: true })
await page.getByRole('button', { name: '复习', exact: true }).click()
if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
  throw new Error('Horizontal overflow in review at 320px')
}
await page.getByRole('button', { name: 'AI 辅助' }).click()
if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
  throw new Error('Horizontal overflow in AI assistant at 320px')
}

const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } })
const desktopPage = await desktop.newPage()
await desktopPage.goto(baseUrl, { waitUntil: 'networkidle' })
await desktopPage.getByRole('heading', { name: '词库' }).waitFor()
const overflowDesktop = await desktopPage.evaluate(
  () => document.documentElement.scrollWidth > window.innerWidth,
)
if (overflowDesktop) throw new Error('Horizontal overflow on desktop')
await desktopPage.screenshot({ path: `${outputDir}/home-desktop.png`, fullPage: true })

const manifestResponse = await desktopPage.request.get(
  new URL('manifest.webmanifest', baseUrl).href,
)
if (!manifestResponse.ok()) throw new Error('PWA manifest was not reachable')
const manifest = await manifestResponse.json()
if (
  !manifest.icons.some((icon) => icon.src === 'icon-192-bookmark.png') ||
  !manifest.icons.some(
    (icon) => icon.src === 'icon-512-bookmark.png' && icon.purpose === 'maskable',
  )
) {
  throw new Error('Bookmark icon entries are missing from the PWA manifest')
}
const iconResponse = await desktopPage.request.get(
  new URL('icon-512-bookmark.png', baseUrl).href,
)
if (!iconResponse.ok()) throw new Error('Bookmark icon was not reachable')
const faviconResponse = await desktopPage.request.get(
  new URL('favicon-bookmark.svg', baseUrl).href,
)
if (!faviconResponse.ok()) throw new Error('Cache-busted favicon was not reachable')

if (browserErrors.length) {
  throw new Error(`Browser console errors:\n${browserErrors.join('\n')}`)
}

console.log(
  JSON.stringify(
    {
      bundledVocabulary: true,
      libraryOrder: true,
      mobileCrud: true,
      numberList: true,
      longPressTouchReorder: true,
      jumpToLatest: true,
      jumpToTop: true,
      swipeBackToList: true,
      historyBackStaysInApp: true,
      compactUiCopy: true,
      noNonSearchPlaceholders: true,
      threeLevelReview: true,
      flashcardRevealAndSwipe: true,
      reviewScopeSettings: true,
      patternWholeHeadword: true,
      markdownRendered: true,
      markdownTable: true,
      chineseFont: true,
      installPromptUi: true,
      apiKeyMaskedWithoutPasswordField: true,
      balanceLoaded: true,
      offlineReload: true,
      aiWaitingFlow: true,
      manualWaitingOrganize: true,
      aiWordRecognition: true,
      aiGlobalEditAndDelete: true,
      aiConversationCopyAndMarkdownExport: true,
      aiRequestCount: aiBodies.length,
      backupDownloadAndRestore: true,
      serviceWorkerActive,
      noHorizontalOverflow: true,
      manifestName: manifest.name,
      bookmarkIcon: true,
      cacheBustedFavicon: true,
      browserErrors,
    },
    null,
    2,
  ),
)

await desktop.close()
await browser.close()
