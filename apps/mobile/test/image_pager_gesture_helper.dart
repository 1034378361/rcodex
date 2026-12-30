import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// 首指过半后再捏合，验证原图接管、放大锁页以及缩回解锁。
Future<void> checkPinchAfterPageDrag(WidgetTester tester) async {
  final viewer = find.byType(InteractiveViewer);
  final initial = tester
      .widget<InteractiveViewer>(viewer)
      .transformationController!;
  final page = tester.widget<PageView>(find.byType(PageView)).controller!;
  final center = tester.getCenter(viewer);
  final width = tester.getSize(viewer).width;
  final left = await tester.startGesture(
    center + Offset(width * .36, 0),
    pointer: 1,
  );
  await left.moveBy(const Offset(-22, 0));
  await tester.pump();
  await left.moveBy(Offset(-width * .60, 0));
  await tester.pumpAndSettle();
  expect(page.page!, greaterThan(.55));
  final right = await tester.startGesture(
    center + Offset(78 - width * .24, 0),
    pointer: 2,
  );
  await tester.pump();
  await right.moveBy(const Offset(60, 0));
  await tester.pump();
  await left.up();
  await right.up();
  await tester.pumpAndSettle();
  expect(page.page, 0);
  expect(
    tester.widget<InteractiveViewer>(viewer).transformationController,
    same(initial),
  );
  expect(initial.value.getMaxScaleOnAxis(), closeTo(1.6, .01));
  await tester.drag(viewer, Offset(-width * .7, 0));
  await tester.pumpAndSettle();
  expect(page.page, 0);
  final a = await tester.startGesture(center - const Offset(80, 0), pointer: 3);
  final b = await tester.startGesture(center + const Offset(80, 0), pointer: 4);
  await tester.pump();
  await b.moveBy(const Offset(-70, 0));
  await tester.pump();
  await b.up();
  await a.up();
  expect(initial.value.getMaxScaleOnAxis(), 1);
  await tester.pumpAndSettle();
  await tester.drag(viewer, Offset(-width * .7, 0));
  await tester.pumpAndSettle();
  expect(page.page, 1);
}
