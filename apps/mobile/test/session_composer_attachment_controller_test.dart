import 'package:flutter_test/flutter_test.dart';
import 'package:remote_vibecoding_mobile/features/session_detail/state/session_composer_attachment_controller.dart';
import 'package:remote_vibecoding_mobile/models/session_attachment.dart';
import 'package:remote_vibecoding_mobile/models/workspace_file_reference.dart';

void main() {
  test('附件限 20 个、引用限 5 个，按路径去重，发送快照不受编辑影响', () {
    final c = SessionComposerAttachmentController();
    addTearDown(c.dispose);
    WorkspaceFileReferenceModel ref(int i) => WorkspaceFileReferenceModel(
      name: 'a',
      path: '/$i',
      size: i,
      modifiedAt: null,
    );
    expect(c.acceptWorkspaceFileReference(ref(1)), ReferenceResult.added);
    expect(c.acceptWorkspaceFileReference(ref(1)), ReferenceResult.duplicate);
    c.replaceReferences([for (var i = 0; i < 8; i++) ref(i)]);
    expect(c.acceptWorkspaceFileReference(ref(9)), ReferenceResult.full);
    c.addAttachments([
      for (var i = 0; i < 25; i++)
        PendingSessionAttachmentModel(name: 'b', path: '/$i', size: i),
    ]);
    final draft = c.takeDraftPayload();
    c.removeAttachmentAt(-1);
    c.removeAttachmentAt(1);
    c.removeWorkspaceFileRefAt(1);
    expect(c.remaining, 1);
    expect(c.pendingWorkspaceFileRefs.length, 4);
    final replacement = PendingSessionAttachmentModel(
      name: 'b',
      path: '/1',
      size: 1,
    );
    final refAgain = ref(1);
    c.addAttachments([replacement]);
    c.acceptWorkspaceFileReference(refAgain);
    c.removeSubmitted(draft.files, draft.refs);
    expect(c.pendingAttachments.single, same(replacement));
    expect(c.pendingWorkspaceFileRefs.single, same(refAgain));
    c.clearAll();
    expect(c.pendingAttachments, isEmpty);
    expect(c.pendingWorkspaceFileRefs, isEmpty);
    expect(draft.files.length, 20);
    expect(draft.refs.length, 5);
  });

  group('SessionComposerAttachmentController (PATROL-62)', () {
    test('附件上限对齐 20，工作区文件引用上限保持 5 不变', () {
      final controller = SessionComposerAttachmentController();
      addTearDown(controller.dispose);

      expect(SessionComposerAttachmentController.maxAttachments, 20);
      expect(SessionComposerAttachmentController.maxWorkspaceRefs, 5);
      expect(controller.remaining, 20);

      final items = List.generate(
        25,
        (i) => PendingSessionAttachmentModel(
          name: 'file_$i.txt',
          path: '/tmp/file_$i.txt',
          size: 1024,
        ),
      );
      controller.addAttachments(items);
      expect(controller.pendingAttachments.length, 20);
      expect(controller.remaining, 0);

      for (var i = 0; i < 5; i++) {
        final res = controller.acceptWorkspaceFileReference(
          WorkspaceFileReferenceModel(
            path: 'lib/f_$i.dart',
            name: 'f_$i.dart',
            size: 128,
            modifiedAt: '2026-12-25T00:00:00Z',
          ),
        );
        expect(res, ReferenceResult.added);
      }
      final sixth = controller.acceptWorkspaceFileReference(
        const WorkspaceFileReferenceModel(
          path: 'lib/f_5.dart',
          name: 'f_5.dart',
          size: 128,
          modifiedAt: '2026-12-25T00:00:00Z',
        ),
      );
      expect(sixth, ReferenceResult.full);
      expect(controller.pendingWorkspaceFileRefs.length, 5);
    });

    test('单文件 20MB 与单轮累计 100MB 防 OOM 校验生效', () {
      final controller = SessionComposerAttachmentController();
      addTearDown(controller.dispose);

      const mb = 1024 * 1024;
      controller.addAttachments([
        const PendingSessionAttachmentModel(
          name: 'huge.bin',
          path: '/tmp/huge.bin',
          size: 21 * mb,
        ),
      ]);
      expect(controller.pendingAttachments, isEmpty);

      controller.addAttachments(
        List.generate(
          6,
          (i) => PendingSessionAttachmentModel(
            name: 'part_$i.bin',
            path: '/tmp/part_$i.bin',
            size: i < 5 ? 20 * mb : 1 * mb,
          ),
        ),
      );
      expect(controller.pendingAttachments.length, 5);
      expect(controller.totalAttachmentBytes, 100 * mb);
      expect(controller.remainingBytes, 0);
    });
  });
}
