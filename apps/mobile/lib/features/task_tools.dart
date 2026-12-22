import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:lucide_icons_flutter/lucide_icons.dart';
import 'package:material_ui/material_ui.dart';

import '../app/state.dart' show clockProvider;
import '../app/task_query.dart';
import '../app/today.dart';
import '../design/controls.dart';
import '../design/theme.dart';
import '../design/toast.dart';
import 'today_calendar.dart' show labelColour;

/// How many filters (besides words) are on — shown as a badge on the filter button.
int filterCount(TaskQuery q) =>
    (q.projectId != null ? 1 : 0) + (q.tag != null ? 1 : 0) + (q.minPriority > 0 ? 1 : 0) + (q.when != 'any' ? 1 : 0);

const _when = [
  ('any', 'Any time'),
  ('overdue', 'Overdue'),
  ('today', 'Today'),
  ('week', 'Next 7 days'),
  ('later', 'Later'),
  ('none', 'No date'),
];
const _priority = [(0, 'Any'), (1, 'Low and up'), (2, 'Medium and up'), (3, 'High only')];
const _priorityChip = {1: 'Low priority and up', 2: 'Medium priority and up', 3: 'High priority'};

/// The search field that is always above the list (spec 0033 §3), with Filters inside it: a badge counts the filters
/// that are on, and a tap opens [TaskFilterSheet].
class TaskSearchField extends StatefulWidget {
  const TaskSearchField({
    super.key,
    required this.query,
    required this.onChanged,
    required this.onFilters,
    this.onFocus,
  });
  final TaskQuery query;
  final ValueChanged<TaskQuery> onChanged;
  final VoidCallback onFilters;
  final VoidCallback? onFocus;
  @override
  State<TaskSearchField> createState() => _TaskSearchFieldState();
}

class _TaskSearchFieldState extends State<TaskSearchField> {
  late final _text = TextEditingController(text: widget.query.text);
  final _focus = FocusNode();

  @override
  void initState() {
    super.initState();
    _focus.addListener(() {
      if (_focus.hasFocus) widget.onFocus?.call();
      setState(() {});
    });
  }

  @override
  void didUpdateWidget(TaskSearchField old) {
    super.didUpdateWidget(old);
    if (widget.query.text != _text.text) _text.text = widget.query.text;
  }

  @override
  void dispose() {
    _text.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final q = widget.query;
    final n = filterCount(q);
    return AnimatedContainer(
      duration: OrvTokens.durationFast,
      height: OrvTokens.sizeTouch,
      decoration: ShapeDecoration(
        color: c.surface,
        shape: smoothShape(OrvTokens.radiusMd, side: BorderSide(color: _focus.hasFocus ? c.accentFill : c.lineStrong)),
      ),
      child: Row(
        children: [
          const SizedBox(width: 12),
          Icon(LucideIcons.search, size: 16, color: c.text2),
          const SizedBox(width: 8),
          Expanded(
            child: TextField(
              key: const Key('task-search'),
              controller: _text,
              focusNode: _focus,
              onChanged: (v) => widget.onChanged(q.copy(text: v)),
              onTapOutside: (_) => _focus.unfocus(),
              textInputAction: TextInputAction.search,
              style: OrvText.body(l).copyWith(fontSize: 15),
              decoration: bareInput(
                l,
                hint: 'Search tasks',
                fontSize: 15,
                padding: const EdgeInsets.symmetric(vertical: 11),
              ),
            ),
          ),
          if (q.text.isNotEmpty)
            OrvIconButton(
              icon: LucideIcons.x,
              label: 'Clear the search',
              bare: true,
              size: OrvTokens.sizeSm,
              onTap: () => widget.onChanged(q.copy(text: '')),
            ),
          Container(width: 1, height: 20, color: c.line),
          Semantics(
            container: true,
            button: true,
            label: 'Filters',
            value: n > 0 ? '$n on' : null,
            excludeSemantics: true,
            child: InkWell(
              customBorder: smoothShape(OrvTokens.radiusSm),
              onTap: () {
                HapticFeedback.selectionClick();
                _focus.unfocus();
                widget.onFilters();
              },
              child: SizedBox(
                height: OrvTokens.sizeTouch,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(LucideIcons.slidersHorizontal, size: 16, color: n > 0 ? c.accentInk : c.text2),
                      if (n > 0) ...[
                        const SizedBox(width: 6),
                        Container(
                          width: 18,
                          height: 18,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: c.accentFill, shape: BoxShape.circle),
                          child: Text(
                            '$n',
                            style: OrvText.caption(l)
                                .copyWith(fontSize: 11, fontWeight: FontWeight.w700, color: c.onAccent),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

/// Under the search field, only when there is something to show: saved filters, one tap each, and every filter that
/// is on as a chip that turns it off, with Save this filter and Clear all (spec 0033 §3).
class TaskFilterChips extends ConsumerStatefulWidget {
  const TaskFilterChips({super.key, required this.query, required this.onChanged});
  final TaskQuery query;
  final ValueChanged<TaskQuery> onChanged;
  @override
  ConsumerState<TaskFilterChips> createState() => _TaskFilterChipsState();
}

class _TaskFilterChipsState extends ConsumerState<TaskFilterChips> {
  final _name = TextEditingController();
  bool _naming = false;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final q = widget.query;
    final projects = ref.watch(projectsProvider).value ?? const <ProjectItem>[];
    final saved = ref.watch(savedFiltersProvider).value ?? const <SavedFilterItem>[];
    final filtering = !q.isEmpty;
    if (!filtering && saved.isEmpty) return const SizedBox.shrink();
    String? projectName(String id) => projects.where((p) => p.id == id).firstOrNull?.name;
    TaskQuery fromSaved(SavedFilterItem f) => TaskQuery.fromJson(f.data);
    final active = saved.where((f) => fromSaved(f) == q).firstOrNull;
    final on = <(String, TaskQuery)>[
      if (q.text.trim().isNotEmpty) ('“${q.text.trim()}”', q.copy(text: '')),
      if (q.when != 'any')
        (_when.firstWhere((w) => w.$1 == q.when, orElse: () => (q.when, q.when)).$2, q.copy(when: 'any')),
      if (q.minPriority > 0) (_priorityChip[q.minPriority] ?? 'Priority', q.copy(minPriority: 0)),
      if (q.projectId != null)
        (q.projectId == 'none' ? 'No project' : (projectName(q.projectId!) ?? 'A project'), q.copy(projectId: null)),
      if (q.tag != null) ('#${q.tag}', q.copy(tag: null)),
    ];
    Widget textButton(String label, VoidCallback tap) => Semantics(
      container: true,
      button: true,
      label: label,
      excludeSemantics: true,
      child: InkWell(
        customBorder: smoothShape(OrvTokens.radiusSm),
        onTap: tap,
        child: Container(
          height: 34,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          alignment: Alignment.center,
          child: Text(
            label,
            style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: c.text),
          ),
        ),
      ),
    );
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 6,
            runSpacing: 6,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              for (final f in saved)
                InputChip(
                  label: Text(f.name),
                  avatar: Icon(LucideIcons.bookmark, size: 13, color: active?.id == f.id ? c.onInverse : c.text3),
                  selected: active?.id == f.id,
                  showCheckmark: false,
                  tooltip: describeQuery(fromSaved(f), projectName: projectName),
                  onPressed: () => widget.onChanged(active?.id == f.id ? TaskQuery.empty : fromSaved(f)),
                  onDeleted: () => ref.read(todayActionsProvider).removeFilter(f.id),
                  deleteButtonTooltipMessage: 'Delete filter ${f.name}',
                  deleteIconColor: active?.id == f.id ? c.onInverse : c.text3,
                  labelStyle: OrvText.small(l)
                      .copyWith(fontWeight: FontWeight.w600, color: active?.id == f.id ? c.onInverse : c.text),
                  selectedColor: c.inverse,
                  backgroundColor: c.surface,
                  shape: const StadiumBorder(),
                  side: BorderSide(color: active?.id == f.id ? Colors.transparent : c.line),
                  visualDensity: VisualDensity.compact,
                ),
              if (active == null)
                for (final (label, off) in on)
                  Semantics(
                    container: true,
                    button: true,
                    label: 'Remove filter $label',
                    excludeSemantics: true,
                    child: GestureDetector(
                      onTap: () {
                        HapticFeedback.selectionClick();
                        widget.onChanged(off);
                      },
                      child: Container(
                        height: 34,
                        padding: const EdgeInsets.only(left: 12, right: 8),
                        decoration: BoxDecoration(
                          color: c.accentSoft,
                          borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            ConstrainedBox(
                              constraints: const BoxConstraints(maxWidth: 200),
                              child: Text(
                                label,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: OrvText.small(l).copyWith(fontWeight: FontWeight.w600, color: c.accentInk),
                              ),
                            ),
                            const SizedBox(width: 5),
                            Icon(LucideIcons.x, size: 13, color: c.accentInk),
                          ],
                        ),
                      ),
                    ),
                  ),
              if (filtering && active == null && !_naming)
                textButton('Save this filter', () => setState(() => _naming = true)),
              if (filtering) textButton('Clear all', () => widget.onChanged(TaskQuery.empty)),
            ],
          ),
          if (_naming && filtering && active == null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Row(
                children: [
                  Expanded(
                    child: OrvField(label: 'Name this filter', controller: _name),
                  ),
                  const SizedBox(width: 8),
                  OrvButton(
                    label: 'Save',
                    small: true,
                    variant: ButtonVariant.primary,
                    onPressed: () async {
                      final n = _name.text.trim();
                      if (n.isEmpty) return;
                      final toaster = Toaster.of(context);
                      await ref.read(todayActionsProvider).saveFilter(null, {
                        ...q.toJson(),
                        'name': n,
                        'order': saved.length,
                      });
                      _name.clear();
                      setState(() => _naming = false);
                      toaster.show('Filter saved', body: n, tone: ToastTone.success);
                    },
                  ),
                  OrvIconButton(
                    icon: LucideIcons.x,
                    label: 'Cancel',
                    bare: true,
                    size: OrvTokens.sizeSm,
                    onTap: () => setState(() => _naming = false),
                  ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

class TaskFilterSheet extends ConsumerStatefulWidget {
  const TaskFilterSheet({super.key, required this.query, required this.onChanged, required this.tasks});
  final TaskQuery query;
  final ValueChanged<TaskQuery> onChanged;
  final List<TaskItem> tasks;
  @override
  ConsumerState<TaskFilterSheet> createState() => _TaskFilterSheetState();
}

/// Filters (spec 0033 §3): When, Priority, Project and Tag as rows of chips, the same as the web's panel. Tapping the
/// chosen chip again goes back to "any"; the footer counts the open tasks that match.
class _TaskFilterSheetState extends ConsumerState<TaskFilterSheet> {
  late TaskQuery _q = widget.query;

  void _set(TaskQuery q) {
    HapticFeedback.selectionClick();
    setState(() => _q = q);
    widget.onChanged(q);
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final c = l.c;
    final projects = (ref.watch(projectsProvider).value ?? const <ProjectItem>[]).where((p) => !p.archived).toList();
    final tags = allTags(widget.tasks);
    final now = ref.watch(clockProvider)();
    final n = widget.tasks.where((t) => t.completedAt == null && taskMatches(t, _q, now)).length;
    Widget chip(String text, bool on, VoidCallback tap, {Color? dot}) => Semantics(
      container: true,
      button: true,
      selected: on,
      label: text,
      excludeSemantics: true,
      child: GestureDetector(
        onTap: tap,
        child: AnimatedContainer(
          duration: OrvTokens.durationFast,
          height: 36,
          padding: const EdgeInsets.symmetric(horizontal: 13),
          decoration: BoxDecoration(
            color: on ? c.inverse : Colors.transparent,
            borderRadius: BorderRadius.circular(OrvTokens.radiusFull),
            border: Border.all(color: on ? Colors.transparent : c.line),
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            children: [
              if (dot != null) ...[
                Container(
                  width: 8,
                  height: 8,
                  decoration: BoxDecoration(color: dot, shape: BoxShape.circle),
                ),
                const SizedBox(width: 6),
              ],
              Flexible(
                child: Text(
                  text,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: OrvText.body(l)
                      .copyWith(fontSize: 13, fontWeight: FontWeight.w500, color: on ? c.onInverse : c.text),
                ),
              ),
            ],
          ),
        ),
      ),
    );
    Widget group(String label, List<Widget> chips) => Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Semantics(
            header: true,
            child: Text(label, style: OrvText.caption(l).copyWith(fontWeight: FontWeight.w600)),
          ),
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: chips),
        ],
      ),
    );
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
          child: Column(
            children: [
              Container(
                width: 36,
                height: 4,
                decoration: BoxDecoration(color: c.line, borderRadius: BorderRadius.circular(OrvTokens.radiusFull)),
              ),
              const SizedBox(height: 12),
              Align(
                alignment: Alignment.centerLeft,
                child: Text('Filters', style: OrvText.heading(l)),
              ),
            ],
          ),
        ),
        Flexible(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                group('When', [
                  for (final (v, name) in _when)
                    chip(name, _q.when == v, () => _set(_q.copy(when: _q.when == v ? 'any' : v))),
                ]),
                group('Priority', [
                  for (final (v, name) in _priority)
                    chip(name, _q.minPriority == v, () => _set(_q.copy(minPriority: _q.minPriority == v ? 0 : v))),
                ]),
                group('Project', [
                  chip('All projects', _q.projectId == null, () => _set(_q.copy(projectId: null))),
                  chip(
                    'No project',
                    _q.projectId == 'none',
                    () => _set(_q.copy(projectId: _q.projectId == 'none' ? null : 'none')),
                  ),
                  for (final p in projects)
                    chip(
                      p.name,
                      _q.projectId == p.id,
                      () => _set(_q.copy(projectId: _q.projectId == p.id ? null : p.id)),
                      dot: labelColour(l, p.colour),
                    ),
                ]),
                if (tags.isNotEmpty)
                  group('Tag', [
                    chip('Any tag', _q.tag == null, () => _set(_q.copy(tag: null))),
                    for (final t in tags) chip('#$t', _q.tag == t, () => _set(_q.copy(tag: _q.tag == t ? null : t))),
                  ]),
              ],
            ),
          ),
        ),
        Container(
          decoration: BoxDecoration(
            border: Border(top: BorderSide(color: c.line)),
          ),
          padding: const EdgeInsets.fromLTRB(20, 10, 16, 12),
          child: Row(
            children: [
              Expanded(child: Text('$n open ${n == 1 ? 'task' : 'tasks'}', style: OrvText.small(l))),
              TextButton(
                onPressed: filterCount(_q) == 0 ? null : () => _set(TaskQuery(text: _q.text)),
                child: const Text('Clear'),
              ),
              const SizedBox(width: 4),
              OrvButton(
                key: const Key('filters-done'),
                label: 'Done',
                small: true,
                variant: ButtonVariant.primary,
                onPressed: () => Navigator.of(context).pop(),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

/// Tags as chips with an input.
class TagsEditor extends StatefulWidget {
  const TagsEditor({super.key, required this.value, required this.onChanged, required this.suggestions});
  final List<String> value;
  final ValueChanged<List<String>> onChanged;
  final List<String> suggestions;
  @override
  State<TagsEditor> createState() => _TagsEditorState();
}

class _TagsEditorState extends State<TagsEditor> {
  final _c = TextEditingController();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _add(String raw) {
    final t = raw.trim().replaceFirst('#', '');
    if (t.isNotEmpty && !widget.value.any((x) => x.toLowerCase() == t.toLowerCase()) && widget.value.length < 20) {
      widget.onChanged([...widget.value, t.length > 40 ? t.substring(0, 40) : t]);
    }
    _c.clear();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final more = widget.suggestions.where((s) => !widget.value.any((v) => v.toLowerCase() == s.toLowerCase())).take(6);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Tags', style: OrvText.muted(l).copyWith(fontWeight: FontWeight.w600)),
        const SizedBox(height: 4),
        Wrap(
          spacing: 6,
          runSpacing: 4,
          children: [
            for (final t in widget.value)
              InputChip(
                label: Text('#$t'),
                onDeleted: () => widget.onChanged(widget.value.where((x) => x != t).toList()),
                deleteButtonTooltipMessage: 'Remove tag $t',
                backgroundColor: Colors.transparent,
                side: BorderSide(color: l.c.line),
              ),
          ],
        ),
        TextField(
          key: const Key('task-tag-input'),
          controller: _c,
          onSubmitted: _add,
          textInputAction: TextInputAction.done,
          style: OrvText.body(l),
          decoration: InputDecoration(
            isDense: true,
            hintText: 'Add a tag',
            hintStyle: OrvText.body(l).copyWith(color: l.c.text3),
            border: InputBorder.none,
          ),
        ),
        if (more.isNotEmpty)
          Wrap(
            spacing: 6,
            children: [
              for (final s in more)
                ActionChip(label: Text('+#$s'), onPressed: () => _add(s), backgroundColor: Colors.transparent),
            ],
          ),
      ],
    );
  }
}

/// A checklist inside a task, with progress.
class ChecklistEditor extends StatefulWidget {
  const ChecklistEditor({super.key, required this.value, required this.onChanged});
  final List<({String id, String text, bool done})> value;
  final ValueChanged<List<({String id, String text, bool done})>> onChanged;
  @override
  State<ChecklistEditor> createState() => _ChecklistEditorState();
}

class _ChecklistEditorState extends State<ChecklistEditor> {
  final _c = TextEditingController();
  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l = context.orv;
    final v = widget.value;
    final done = v.where((c) => c.done).length;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Text('Steps', style: OrvText.muted(l).copyWith(fontWeight: FontWeight.w600)),
        if (v.isNotEmpty) ...[
          const SizedBox(height: 6),
          Row(
            children: [
              Expanded(
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(OrvTokens.radiusXs),
                  child: LinearProgressIndicator(
                    value: done / v.length,
                    minHeight: 6,
                    backgroundColor: l.c.line,
                    color: l.accent,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Text('$done/${v.length}', style: OrvText.muted(l)),
            ],
          ),
        ],
        for (final (i, c) in v.indexed)
          Row(
            children: [
              Checkbox(
                value: c.done,
                semanticLabel: 'Done: ${c.text}',
                onChanged: (x) => widget.onChanged([
                  for (final (j, e) in v.indexed) j == i ? (id: e.id, text: e.text, done: x ?? false) : e,
                ]),
              ),
              Expanded(
                child: Text(
                  c.text,
                  style: OrvText.body(l).copyWith(
                    color: c.done ? l.c.text2 : l.c.text,
                    decoration: c.done ? TextDecoration.lineThrough : null,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Remove step ${i + 1}',
                icon: Icon(LucideIcons.x, size: 16, color: l.c.text3),
                onPressed: () => widget.onChanged([
                  for (final (j, e) in v.indexed)
                    if (j != i) e,
                ]),
              ),
            ],
          ),
        TextField(
          key: const Key('task-step-input'),
          controller: _c,
          textInputAction: TextInputAction.done,
          onSubmitted: (t) {
            final s = t.trim();
            if (s.isNotEmpty && v.length < 100) {
              widget.onChanged([
                ...v,
                (id: DateTime.now().microsecondsSinceEpoch.toRadixString(36), text: s, done: false),
              ]);
            }
            _c.clear();
          },
          style: OrvText.body(l),
          decoration: InputDecoration(
            isDense: true,
            hintText: 'Add a step',
            hintStyle: OrvText.body(l).copyWith(color: l.c.text3),
            border: InputBorder.none,
          ),
        ),
      ],
    );
  }
}
