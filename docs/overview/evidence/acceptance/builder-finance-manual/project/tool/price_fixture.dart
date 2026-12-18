// Fictional, deterministic prices for the Finance Manual demo. Not market data; it never contacts a real service.
// Run it next to the app: dart run tool/price_fixture.dart
import 'dart:io';

const fixturePort = 8787;
const fixtureOrigin = 'http://127.0.0.1:$fixturePort';
const trendingJson = r'{"note":"Fictional demo prices, not market data.","stocks":[{"symbol":"AAPL","company":"Apple Inc","price":"$152.87","change":"+1.45%","letter":"A","direction":"up"},{"symbol":"GOOG","company":"Google Inc","price":"$2,899.34","change":"+0.78%","letter":"G","direction":"up"},{"symbol":"AMZN","company":"Amazon","price":"$3,245.12","change":"-0.34%","letter":"a","direction":"down"}]}';

/// Serves GET /v1/trending on 127.0.0.1, with CORS for the web build.
Future<HttpServer> startPriceFixture({int port = fixturePort}) async {
  final server = await HttpServer.bind(InternetAddress.loopbackIPv4, port);
  server.listen((request) {
    final response = request.response
      ..headers.set('access-control-allow-origin', '*')
      ..headers.contentType = ContentType.json;
    if (request.method == 'GET' && request.uri.path == '/v1/trending') {
      response.write(trendingJson);
    } else {
      response
        ..statusCode = HttpStatus.notFound
        ..write('{"error":"not found"}');
    }
    response.close();
  });
  return server;
}

Future<void> main() async {
  final server = await startPriceFixture();
  stdout.writeln('Fictional prices on http://${server.address.host}:${server.port}/v1/trending (Ctrl+C stops it)');
}
