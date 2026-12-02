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

4. Click the selected option(s) using JavaScript (avoids overlay issues):
```bash
agent-browser eval "
  let divs = document.querySelectorAll('div');
  for (const d of divs) {
    if (d.textContent.startsWith('<option_prefix>') && d.offsetHeight > 0 && d.offsetHeight < <max_height>) {
      d.click(); break;
    }
  }
"
```
   - Use unique text prefix from the option to identify it
   - For multiple selections, chain multiple eval calls with `&&`

5. Output to user (in the commentary channel):
   - Question number, type, score
   - Question text (summarized if long)
   - All options (abbreviated)
   - Your selected answer and brief reasoning

6. Navigate to next question:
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

### Step 6: Clean Up

```bash
agent-browser close --all
```

## Important Notes

- **Always use JavaScript click** (`agent-browser eval`) for option selection instead of `agent-browser click @ref`, because footer/overlay elements often block click points.
- **Variable name uniqueness**: When chaining multiple `eval` calls in the same page context, use unique variable names (e.g., `divs1`, `divs2`, etc.) to avoid `Identifier already declared` errors.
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
