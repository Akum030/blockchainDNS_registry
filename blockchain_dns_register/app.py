from flask import Flask, send_file, jsonify, request
import requests
import os

app = Flask(__name__)

# Configuration
API_BASE_URL = "http://localhost:3007"
HTML_FILE = "public/index.html"

@app.route('/')
def index():
    """Serve the main UI page"""
    return send_file(HTML_FILE)

@app.route('/health')
def health():
    """Health check endpoint"""
    return jsonify({
        "status": "running",
        "ui_server": "Flask",
        "port": 8765
    })

# Proxy endpoints to the API
@app.route('/api/health', methods=['GET'])
def api_health():
    """Proxy to API health endpoint"""
    try:
        response = requests.get(f"{API_BASE_URL}/health")
        return response.json(), response.status_code
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/validate', methods=['POST'])
def api_validate():
    """Proxy to API validate endpoint"""
    try:
        response = requests.post(
            f"{API_BASE_URL}/validate",
            json=request.json,
            headers={'Content-Type': 'application/json'}
        )
        return response.json(), response.status_code
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/register', methods=['POST'])
def api_register():
    """Proxy to API register endpoint"""
    try:
        response = requests.post(
            f"{API_BASE_URL}/register",
            json=request.json,
            headers={'Content-Type': 'application/json'}
        )
        return response.json(), response.status_code
    except Exception as e:
        return jsonify({"error": str(e)}), 500

@app.route('/api/resolve', methods=['GET'])
def api_resolve():
    """Proxy to API resolve endpoint"""
    try:
        domain = request.args.get('domain')
        response = requests.get(f"{API_BASE_URL}/resolve?domain={domain}")
        return response.json(), response.status_code
    except Exception as e:
        return jsonify({"error": str(e)}), 500

if __name__ == '__main__':
    # Check if HTML file exists
    if not os.path.exists(HTML_FILE):
        print(f"ERROR: {HTML_FILE} not found!")
        exit(1)
    
    print("\n🚀 NeuraDNS UI Server (Flask)")
    print("=" * 40)
    print(f"📡 UI Server: http://0.0.0.0:8765")
    print(f"🔗 API Backend: {API_BASE_URL}")
    print(f"📄 Serving: {HTML_FILE}")
    print("\nEndpoints:")
    print("  GET  http://0.0.0.0:8765/         - UI")
    print("  GET  http://0.0.0.0:8765/health   - UI Health")
    print("  POST http://0.0.0.0:8765/api/register")
    print("  POST http://0.0.0.0:8765/api/validate")
    print("  GET  http://0.0.0.0:8765/api/resolve")
    print("\n✅ Ready!\n")
    
    # Run on all interfaces (0.0.0.0) so it's accessible externally
    app.run(host='0.0.0.0', port=8765, debug=False)
