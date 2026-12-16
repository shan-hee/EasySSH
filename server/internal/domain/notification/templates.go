package notification

// 告警通知邮件模板
const alertTemplate = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
            line-height: 1.6;
            color: #333;
            max-width: 600px;
            margin: 0 auto;
            padding: 20px;
        }
        .container {
            background-color: #ffffff;
            border-radius: 8px;
            padding: 30px;
            box-shadow: 0 2px 4px rgba(0,0,0,0.1);
        }
        .header {
            text-align: center;
            padding-bottom: 20px;
            border-bottom: 2px solid #f0f0f0;
        }
        .header h1 {
            color: #dc2626;
            margin: 0;
            font-size: 24px;
        }
        .content {
            padding: 20px 0;
        }
        .alert-box {
            background-color: #fef2f2;
            border-left: 4px solid #dc2626;
            padding: 15px;
            margin: 15px 0;
            border-radius: 4px;
        }
        .info-item {
            margin: 8px 0;
        }
        .info-label {
            font-weight: 600;
            color: #64748b;
            display: inline-block;
            min-width: 100px;
        }
        .footer {
            text-align: center;
            padding-top: 20px;
            border-top: 2px solid #f0f0f0;
            color: #64748b;
            font-size: 14px;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>⚠️ 系统告警通知</h1>
        </div>

        <div class="content">
            <p>您好，<strong>{{.Username}}</strong>：</p>

            <p>您的系统触发了以下告警：</p>

            <div class="alert-box">
                <div class="info-item">
                    <span class="info-label">告警时间：</span>
                    <span>{{.AlertTime}}</span>
                </div>
                <div class="info-item">
                    <span class="info-label">告警类型：</span>
                    <span>{{.AlertType}}</span>
                </div>
                <div class="info-item">
                    <span class="info-label">告警内容：</span>
                    <span>{{.AlertMessage}}</span>
                </div>
            </div>

            <p>请及时登录系统查看详细信息并处理相关问题。</p>
        </div>

        <div class="footer">
            <p>此邮件由 EasySSH 系统自动发送，请勿直接回复。</p>
            <p style="margin: 5px 0;">© 2024 EasySSH. All rights reserved.</p>
        </div>
    </div>
</body>
</html>
`

const loginAlertTemplate = `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.6; color: #333; max-width: 600px; margin: 0 auto; padding: 20px; }
        .container { background-color: #ffffff; border-radius: 8px; padding: 30px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
        .header { text-align: center; padding-bottom: 20px; border-bottom: 2px solid #f0f0f0; }
        .header h1 { color: {{if .Device}}#f59e0b{{else}}#3b82f6{{end}}; margin: 0; font-size: 24px; }
        .content { padding: 20px 0; }
        .info-box { background-color: {{if .Device}}#fffbeb{{else}}#eff6ff{{end}}; border-left: 4px solid {{if .Device}}#f59e0b{{else}}#3b82f6{{end}}; padding: 15px; margin: 15px 0; border-radius: 4px; }
        .info-item { margin: 8px 0; }
        .info-label { font-weight: 600; color: #64748b; display: inline-block; width: 100px; }
        .footer { text-align: center; padding-top: 20px; border-top: 1px solid #f0f0f0; color: #64748b; font-size: 12px; }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <h1>{{if .Device}}🆕 新设备登录告警{{else}}📍 新地点登录告警{{end}}</h1>
        </div>
        <div class="content">
            <p>尊敬的 <strong>{{.Username}}</strong>，</p>
            <p>我们检测到您的账户在{{if .Device}}一个新设备上{{else}}一个新的地理位置{{end}}登录：</p>
            <div class="info-box">
                {{if .Device}}
                <div class="info-item"><span class="info-label">设备名称：</span>{{.DeviceName}}</div>
                <div class="info-item"><span class="info-label">IP 地址：</span>{{.IPAddress}}</div>
                <div class="info-item"><span class="info-label">地理位置：</span>{{.Location}}</div>
                {{else}}
                <div class="info-item"><span class="info-label">地理位置：</span>{{.Location}}</div>
                <div class="info-item"><span class="info-label">IP 地址：</span>{{.IPAddress}}</div>
                {{end}}
                <div class="info-item"><span class="info-label">登录时间：</span>{{.LoginTime}}</div>
            </div>
            <p>如果这是您本人的操作，请忽略此邮件。如果不是，请立即修改密码并检查账户安全。</p>
        </div>
        <div class="footer">
            <p>此邮件由 {{.SystemName}} 系统自动发送，请勿直接回复。</p>
        </div>
    </div>
</body>
</html>
`
