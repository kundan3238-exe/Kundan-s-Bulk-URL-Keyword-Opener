# Bulk URL Keyword Opener

A Chrome extension designed to simplify bulk URL opening through keyword-based processing.

## 🚀 Overview

Bulk URL Keyword Opener helps streamline workflows involving multiple URLs by providing a convenient way to process and open URLs based on keywords.

## ✨ Features

- Bulk URL processing
- Keyword-based URL handling
- URL normalization and validation
- Duplicate URL detection
- URL processing and verification
- Processing statistics and reports
- Lightweight Chrome extension interface

## 📁 Project Structure

```text
opener/
├── background.js
├── manifest.json
├── popup.html
├── popup.css
├── popup.js
├── package.json
├── src/
│   ├── constants.js
│   ├── dedupe.js
│   ├── engine.js
│   ├── normalize.js
│   ├── parser.js
│   ├── report.js
│   ├── stats.js
│   ├── ui.js
│   ├── validate.js
│   └── verification.js
├── tests/
├── icons/
└── README.md
```

## 🛠️ Installation

### Install locally (Developer Mode)

1. Clone this repository:

   ```bash
   git clone https://github.com/YOUR_USERNAME/bulk-url-keyword-opener.git
   ```

2. Open Google Chrome.
3. Navigate to `chrome://extensions/`.
4. Enable **Developer mode**.
5. Click **Load unpacked**.
6. Select the extension folder containing `manifest.json`.

The extension should now appear in your Chrome toolbar.

## 💻 Development

Clone the repository and navigate to the project directory:

```bash
git clone https://github.com/YOUR_USERNAME/bulk-url-keyword-opener.git
cd bulk-url-keyword-opener
```

Refer to `package.json` for available development and testing scripts.

## 🧪 Testing

The project includes a test suite under the `tests/` directory.

Run the available test script using:

```bash
npm test
```

Check `package.json` for the configured test command.

## 🔐 Permissions

The extension uses permissions declared in `manifest.json`. Review these permissions before installation.

## 🤝 Contributing

Contributions, issues, and feature suggestions are welcome!

1. Fork the repository.
2. Create a feature branch.
3. Commit your changes.
4. Open a Pull Request.

## 📄 License

A license has not yet been specified. Please check with the repository owner before reusing or redistributing this project.

---

**Developed by Kundan Atel**
