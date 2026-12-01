// Served at / and /status so anyone opening the server in a browser sees it is up.
export const statusPage = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>INSM Uganda Server Status</title>
    <link rel="icon" href="/assets/favicon.ico">
    <style>
        body {
            display: flex;
            justify-content: center;
            align-items: center;
            min-height: 100vh;
            margin: 0;
            padding: 16px;
            box-sizing: border-box;
            background-color: #201620; /* Lilac 900 */
            font-family: Arial, sans-serif;
        }
        .status {
            text-align: center;
            width: 100%;
            max-width: 480px;
            box-sizing: border-box;
            overflow-wrap: anywhere;
            padding: 24px;
            border: 1px solid #5f4361; /* Lilac 700 */
            border-radius: 8px;
            background-color: #3f2d40; /* Lilac 800 */
            box-shadow: 0 2px 10px rgba(0, 0, 0, 0.2);
        }
        h1 {
            color: #f5f5dd; /* Brand white */
            font-size: 1.6rem;
        }
        p {
            color: #fbfbf1; /* White 200 */
            line-height: 1.5;
        }
        a {
            color: #98c8cc; /* Teal */
            text-decoration: none;
        }
        a:hover {
            text-decoration: underline;
        }
        img {
            max-width: 150px;
            margin-bottom: 15px;
            border-radius: 8px;
        }
    </style>
</head>
<body>
    <div class="status">
        <img src="/assets/logo.png" alt="INSM Uganda Logo">
        <h1>INSM Uganda Server is Live</h1>
        <p>The International Network for Single Mothers Uganda server is up and running.</p>
        <p>For any inquiries, contact us at <a href="mailto:partnership@insmuganda.org">partnership@insmuganda.org</a></p>
    </div>
</body>
</html>`;
