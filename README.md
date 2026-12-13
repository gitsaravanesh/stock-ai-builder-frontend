# rthx

*Decode the market rhythm.*

Static frontend for rthx (rthx.trade), the market recovery analysis dashboard. It is deployed to the S3 bucket `rthx.trade` in `ap-south-1` (Mumbai) by GitHub Actions.

## Repository layout

```text
stock-ai-web-ui/
├── .github/workflows/deploy.yml  # GitHub Actions → AWS S3 deployment
├── site/
│   ├── index.html                # Dashboard application
│   ├── favicon.*, icon-*.png,    # Favicons, app icons, manifest and link-preview
│   │   site.webmanifest,         #   image, copied unchanged from the brand kit's
│   │   og-image-1200x630.png     #   04_Website folder
│   └── assets/
│       ├── brand/                # Logo SVGs from the brand kit (02_Logos)
│       └── dashboard-preview.png
└── README.md
```

## Brand

The site follows the rthx brand guidelines (v1.0, December 2026):

- **Logo:** the header uses the supplied horizontal logo (colour on the light theme, reversed on the dark theme), and the footer uses the simplified icon. The wordmark is artwork. Never retype "rthx" in a font to stand in for it.
- **Type:** Jost from Google Fonts, Regular 400 for body text and Medium 500 for headings.
- **Colour:** Market Slate, Signal Blue and Rhythm Red, with the supporting tones. Light theme uses Cloud `#F4F5F8` as the background; dark theme uses Night `#0F1218`, Snow and Fog, and Blue Bright for blue.
- **Up and down:** like the logo's wicks, blue means a rise and red means a fall, so the dashboard uses blue for "up" and red for "down", not green.
- **Candle motif:** the current-time marker on the day strip and the right/missed marks on the Results scorecard are drawn as small candles.

To update the logos or icons, copy the new files over the same names from the brand kit.

## Dashboard behaviour

The dashboard is written for people with no trading background. It uses plain words and rupee prices, and avoids jargon or rankings that would push anyone toward a stock.

- **Probability in words:** each AI probability is turned into a label: 65%+ "Likely to rise", 55-64% "Leaning up", 46-54% "Too close to call", 36-45% "Leaning down", 35% or less "Likely to fall". A bar marks where 50/50 sits.
- **Prices instead of percentages:** the expected move and range are shown as rupee prices worked out from the last close, for example "Last close ₹159.30 → best guess ₹160.10".
- **Reasons on request:** the AI's reasoning, what could help, what could hurt, and the risk level are hidden behind a **Why?** link on each card.
- **Ordering:** stocks are listed by biggest drop first, never by score.

### Tabs

- **Today (morning guesses):** the newest `stock_ai_report.json` dated on or before today in IST. Each stock's drop and last close come from that date's `stock_analysis_dataset.json`. An older report is labelled with its date, with weekend-aware wording.
- **Results (how they did):** the newest `evaluation.json` with at least one checkable row, searching up to 14 dates back. Before 4:00 PM IST only earlier dates count; from 4:00 PM today's results count too. Shows "N of M calls were right", how many prices stayed inside the expected range, and a Right / Missed / Couldn't check mark for each stock. A **Day** dropdown picks any past date. A note appears when a newer date was skipped.
- **After close (evening preview):** the newest `next_trading_day_report.json` dated on or before today in IST. `stock-next-day-function` writes it at 4:00 PM IST on weekdays, and it is a preview of the next trading day. It uses the same card as Today and says it is based on past price patterns only. Once a morning report exists for a later date, the preview is out of date. The tab then hides it and points to Today until the next 4:00 PM run. If this file can't be loaded, only this tab shows an error.

### Other behaviour

- **Tab by time of day (IST):** the page opens on the tab that fits the time. On weekdays that is After close from midnight to 7:00 AM, Today from 7:00 AM to 3:30 PM, and Results from 3:30 PM. At weekends it opens on After close. A tab picked by hand stays until the time moves into the next section. The page then switches, and a "Go to …" link leads back to the suggested tab.
- **Now bar:** a bar above the tabs shows the IST time and date, and the market status (Market open, Opens 9:15 AM, Market closed or Weekend). Below them is one sentence on what is happening and a 24-hour strip (Preview, Today, Results) with a dot at the current time. The strip is hidden at weekends.
- Light and dark themes follow the system setting and can be switched manually.
- The page refreshes every 60 seconds, which also updates the now bar. Market hours are weekdays, 9:15 AM-3:30 PM IST; holidays are not tracked.
- Finding the latest files requires listing the results bucket. A failed listing shows a friendly error with the technical detail underneath.

## 1. Create/configure the website bucket

The bucket must be in `ap-south-1` (Mumbai) and have static website hosting enabled. Run from an AWS CLI profile with permission to configure the bucket:

```bash
aws s3api put-bucket-website \
  --bucket rthx.trade \
  --website-configuration '{"IndexDocument":{"Suffix":"index.html"},"ErrorDocument":{"Key":"index.html"}}' \
  --region ap-south-1
```

For direct S3 website endpoint access, the site objects must be publicly readable. If using this approach, turn off **Block all public access** for this website bucket, then apply this bucket policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadWebsiteFiles",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::rthx.trade/*"
    }
  ]
}
```

Keep public access blocked if you put CloudFront in front of a private S3 origin using Origin Access Control (recommended for HTTPS and production use). The S3 website endpoint itself supports HTTP only.

## 2. Create an IAM role for GitHub Actions (OIDC)

Use GitHub OIDC instead of storing AWS access keys in GitHub.

### GitHub OIDC provider

In IAM, create an OpenID Connect identity provider if one does not already exist:

- Provider URL: `https://token.actions.githubusercontent.com`
- Audience: `sts.amazonaws.com`

### Role trust policy

Create an IAM role for web identity and use this trust policy. Replace `YOUR_GITHUB_ORG` and `YOUR_REPOSITORY` with the actual GitHub owner/org and repository name.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "Federated": "arn:aws:iam::017118229810:oidc-provider/token.actions.githubusercontent.com"
      },
      "Action": "sts:AssumeRoleWithWebIdentity",
      "Condition": {
        "StringEquals": {
          "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
          "token.actions.githubusercontent.com:sub": "repo:YOUR_GITHUB_ORG/YOUR_REPOSITORY:ref:refs/heads/main"
        }
      }
    }
  ]
}
```

### Role permissions policy

Attach this inline policy to the role. It allows deployment only to this website bucket.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListWebsiteBucket",
      "Effect": "Allow",
      "Action": ["s3:ListBucket"],
      "Resource": "arn:aws:s3:::rthx.trade"
    },
    {
      "Sid": "ManageWebsiteObjects",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::rthx.trade/*"
    }
  ]
}
```

Copy the role ARN after creating it.

## 3. Add the GitHub secret

In the GitHub repository, open **Settings → Secrets and variables → Actions → New repository secret**:

- Name: `AWS_ROLE_ARN`
- Value: the IAM role ARN created above, for example `arn:aws:iam::017118229810:role/GitHubActionsStockAIWebDeploy` (use your actual role ARN).

No AWS access key or secret access key is needed.

## 4. Deploy

1. Push this repository to GitHub, using `main` as the default branch.
2. Add the `AWS_ROLE_ARN` repository secret.
3. Push a change under `site/`, or manually run **Actions → Deploy rthx UI to S3 → Run workflow**.
4. Check the workflow run. It syncs `site/` to the bucket root and removes deleted site files (`--delete`).

The website endpoint is:

```text
http://rthx.trade.s3-website.ap-south-1.amazonaws.com
```

## 5. Allow the browser to read the existing results bucket

The dashboard lists and fetches JSON from `saravanesh-stock-ai-results`. The public S3 setup below exposes **all object names** in that bucket and allows anyone to read the four named JSON files. Use it only when that exposure is acceptable; otherwise use a secured API or a separately maintained public manifest instead.

Add these statements to the existing results bucket policy (retain any other statements you need). Public bucket policies also require appropriate bucket- and account-level Block Public Access settings.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicListResults",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::saravanesh-stock-ai-results"
    },
    {
      "Sid": "PublicReadDashboardJson",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": [
        "arn:aws:s3:::saravanesh-stock-ai-results/*/*/*/stock_ai_report.json",
        "arn:aws:s3:::saravanesh-stock-ai-results/*/*/*/evaluation.json",
        "arn:aws:s3:::saravanesh-stock-ai-results/*/*/*/stock_analysis_dataset.json",
        "arn:aws:s3:::saravanesh-stock-ai-results/*/*/*/next_trading_day_report.json"
      ]
    }
  ]
}
```

In the results bucket's CORS configuration, allow the actual website origin, for example:

```json
[
  {
    "AllowedHeaders": ["*"],
    "AllowedMethods": ["GET", "HEAD"],
    "AllowedOrigins": [
      "https://rthx.trade",
      "http://rthx.trade",
      "http://rthx.trade.s3-website.ap-south-1.amazonaws.com"
    ],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3000
  }
]
```

Add any other origins you actually use, such as a CloudFront or local-preview URL.

## Local preview

From the repository root:

```bash
python -m http.server 8000 --directory site
```

Open `http://localhost:8000`.

## Important

This is an experimental market-research dashboard, not investment advice. Keep the website bucket separate from the private results/data bucket. Do not commit AWS credentials, private market data, or secrets to this repository.
