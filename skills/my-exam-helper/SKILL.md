---
name: my-exam-helper
description: Online exam automation via agent-browser. Opens an exam URL with a pre-authenticated browser profile, reads and answers each question, takes screenshots, and submits. Use when the user asks to complete an online exam, e.g. "做试卷", "帮我考试", "exam helper", "做题", "开始考试", or provides an exam URL.
---

# my-exam-helper

Online exam automation via agent-browser. Opens an exam URL with a pre-authenticated browser profile, reads each question, analyzes and answers it, takes screenshots, and submits.

Trigger: "做试卷", "帮我考试", "exam helper", "做题", "开始考试", "online exam"

## Prerequisites

- `agent-browser` CLI installed and working
- A browser profile with valid login session (or credentials for re-authentication)
- Exam URL provided by user

## Configuration

Ask user for (or use defaults if previously provided):

| Parameter | Description | Default |
|-----------|-------------|---------|
| `EXAM_URL` | The exam page URL | (required from user) |
| `PROFILE` | agent-browser profile path | `$HOME/.agent-browser/profile/autotask7` |
| `USERNAME` | Login username | (ask if login needed) |
| `PASSWORD` | Login password | (ask if login needed) |

## Workflow

### Step 1: Launch Browser and Open Exam

```bash
# Close any existing session first
agent-browser close --all

# Open exam page with profile
agent-browser --profile "$PROFILE" --headed "false" --args "--lang=zh-CN,--accept-lang=zh-CN" open "$EXAM_URL"
```

> **CRITICAL: Every single `agent-browser` command in this session MUST include `--profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN"`.**
> This applies to ALL commands: `open`, `navigate`, `wait`, `eval`, `click`, `fill`, `snapshot`, `get`, `find`, `screenshot`, `close` - every one.
> Without these flags, agent-browser may spawn a new browser context without the saved login session, causing unnecessary re-login.

Example of correct usage:
```bash
# ALL commands carry profile and args:
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" wait 5000
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" snapshot -i
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" click e3
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" fill e10 "username"
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" eval "document.title"
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" get text body
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" screenshot /tmp/exam_q1.png
agent-browser --profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN" find role button click --name "下一题"
```

Wait 5 seconds for SPA rendering, then check:
```bash
agent-browser wait 5000
agent-browser eval "JSON.stringify({url: window.location.href, title: document.title})"
```

### Step 2: Handle Login (if redirected)

If URL contains `login.htm` or title is "登录":

1. Get snapshot to find form fields:
```bash
agent-browser snapshot -i
```

2. Fill credentials and submit:
```bash
agent-browser fill <username_field_ref> "$USERNAME"
agent-browser fill <password_field_ref> "$PASSWORD"
agent-browser click <login_button_ref>
```

3. If SMS verification is required (page shows "二次认证" or "短信验证"):
   - Click "获取验证码" button
   - Ask user for the SMS code
   - Fill the code and press Enter

4. If account selection page appears (shows multiple accounts):
   - Select the personal account (个人账号)
   - Click "登录"

5. Wait for exam page to load, verify URL matches the exam URL.

### Step 3: Read and Answer Questions (Loop)

For each question:

1. Wait and capture question:
```bash
agent-browser wait 2000
agent-browser screenshot /tmp/exam_q<N>.png
agent-browser get text body
```

2. Parse the question:
   - Identify question number, type (单选题/不定项选择题/判断题), and score
   - Extract the question text and all options

3. Analyze and determine the correct answer(s):
   - Apply domain knowledge to select the best answer
   - For 单选题: select exactly one option
   - For 不定项选择题: select all applicable options
   - For 判断题: select 正确 or 错误

4. Click the selected option(s) using snapshot refs (MANDATORY approach):
```bash
# First get the interactive snapshot to find option refs
agent-browser snapshot -i
# Then click each selected option using its ref (one click per option)
agent-browser click <option_ref>
# For multi-select, repeat for each option
agent-browser click <option_ref_2>
```
   - **NEVER use `agent-browser eval` with `d.click()` for option selection.** JS `.click()` events are frequently not captured by the SPA framework, especially for multi-select questions where some options silently fail to register.
   - Always use `agent-browser click <ref>` which dispatches real DOM events the framework can intercept.

5. **MANDATORY VERIFICATION** (do NOT skip this step):
   After clicking all selected options, verify the selection state matches your intended answer BEFORE navigating to the next question.
```bash
agent-browser wait 500
agent-browser snapshot -i
```
   - In the snapshot output, check that each intended option shows a selected/active visual state (e.g., class changes, aria-checked, or visual highlighting).
   - Also check the sidebar: the question should now show "已作答" instead of "未作答".
   - **If verification fails** (an option is not selected, or sidebar still shows "未作答"):
     1. Re-click the missing option(s) using `agent-browser click <ref>`
     2. Re-verify
     3. If still failing after 2 attempts, take a screenshot and try scrolling the option into view first, then click
   - **Only proceed to the next question after verification passes.**

6. Output to user (in the commentary channel):
   - Question number, type, score
   - Question text (summarized if long)
   - All options (abbreviated)
   - Your selected answer and brief reasoning
   - Verification result (e.g., "Q1 verified: A selected OK")

7. Navigate to next question:
```bash
agent-browser find role button click --name "下一题"
```

Repeat until all questions are answered.

### Step 4: Submit Exam

On the last question, the button will be "交 卷" instead of "下一题":

```bash
agent-browser find role button click --name "交 卷"
```

A confirmation dialog will appear ("是否确认交卷？"):
```bash
agent-browser snapshot -i
# Find and click "确 定" button
agent-browser click <confirm_button_ref>
```

### Step 5: Capture Result

```bash
agent-browser wait 8000
agent-browser screenshot /tmp/exam_result.png
agent-browser get text body
```

Report to user:
- Pass/Fail status
- Score
- Any other result details shown on the page

### Step 6: Save Exam Record and Upload

After capturing the result, generate a comprehensive exam record markdown file and upload it to the document library.

1. Create a markdown file at `/tmp/exam_<short_name>.md` containing:
   - **Exam info table**: exam name, candidate name, employee ID, date, duration, passing score, total attempts
   - **Result summary table**: attempt number, score, pass/fail, notes
   - **Per-question detail** (for every question):
     - Question number, type (单选/不定项/判断), score
     - Full question text
     - All options in a table with selection status marked
     - Selected answer(s)
     - **判断依据** (reasoning): brief explanation of why each option was chosen or rejected
   - **Post-exam analysis** (if score < passing):
     - Which questions were wrong
     - Root cause of errors (knowledge gap vs technical issue like click failure)
     - Lessons learned

2. Upload via mylink.sh:
```bash
export ANTCODE_TOKEN="<token>"  # from user's shell config if not set
/home/zhaoyong.zzy/common/sh/mylink.sh -sf /tmp/exam_<short_name>.md
```
   - `<short_name>`: use a short identifier like `exam_cy26_tech_risk`
   - Report the uploaded URL to the user

3. If the exam was retaken (multiple attempts), include ALL attempts in the record and note improvements between attempts.

### Step 7: Clean Up

```bash
agent-browser close --all
```

## Important Notes

- **ALWAYS include `--profile "$PROFILE" --args "--lang=zh-CN,--accept-lang=zh-CN"` on EVERY `agent-browser` command.** This is not optional. If any command omits these flags, agent-browser may lose the browser session context and require re-login. This is the #1 operational mistake to avoid.
- **ALWAYS use `agent-browser click <ref>` for option selection.** Get refs via `agent-browser snapshot -i`, then click each ref individually. NEVER use `agent-browser eval` with JS `.click()` - this is the #1 cause of silent click failures, especially on multi-select questions where the SPA framework does not register synthetic click events.
- **MANDATORY post-click verification:** After selecting options for EVERY question (single or multi-select), take a `snapshot -i` and confirm the visual selection state matches your intended answer. Check the sidebar shows "已作答". If verification fails, re-click and re-verify before proceeding. This is a hard requirement - skipping it will cause lost points on multi-select questions.
- **Multi-select questions are high-risk:** For 不定项选择题, click each option as a separate `agent-browser click <ref>` command (not chained). Verify EACH option individually in the post-click snapshot.
- **Variable name uniqueness**: If you must use `eval` for any purpose (e.g., navigation helpers), use unique variable names (e.g., `links1`, `links2`, etc.) to avoid `Identifier already declared` errors.
- **SPA rendering**: Always wait 2-5 seconds after navigation before reading content.
- **Screenshot naming**: Use `/tmp/exam_q<N>.png` for questions and `/tmp/exam_result.png` for the result page.
- **Timer awareness**: Note the countdown timer shown in the page. If time is running low, prioritize speed over detailed analysis.
- **Question navigation**: The sidebar shows question status (已作答/未作答). Use "查看" links to navigate to specific questions if needed.
- **If login session expires mid-exam**: The page will redirect to login. Re-authenticate and navigate back to the exam URL.

## Error Handling

| Error | Action |
|-------|--------|
| Element covered by overlay | Use JS click instead of ref click |
| `Identifier already declared` | Use unique variable names in eval |
| Page redirects to login | Re-authenticate (Step 2) |
| Page goes to about:blank | Close and reopen with profile |
| Headed mode fails (no DISPLAY) | Use headless mode (`--headed "false"`) |
| Daemon already running with wrong options | `agent-browser close --all` first |

## Example Session Log

```
User: 帮我做这个试卷 https://exam.xxx-inc.cn/taking?did=xxx

Agent:
1. Opening exam page...
2. Login required - filling credentials...
3. SMS code needed - please check your phone.
   User: 035408
4. Code accepted, account selected, entering exam...
5. Q1 (单选, 5分): [question text] → Answer: B [reasoning]
6. Q2 (单选, 5分): [question text] → Answer: C [reasoning]
   ...
15. Q15 (判断, 10分): [question text] → Answer: B [reasoning]
16. Submitting exam...
17. Result: PASSED - Score: 100/100
```
