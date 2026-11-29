const PLUGIN_ID = "dev.polyrio.local-edit";

function cloneMessageForRender(message: any, newText: string) {
  const prototype = Object.getPrototypeOf(message);
  const clone = Object.assign(Object.create(prototype || Object.prototype), message);
  Object.defineProperty(clone, "content", {
    value: newText,
    writable: true,
    configurable: true,
    enumerable: true,
  });
  return clone;
}

function findActionSheet(element: any, ActionSheet: any): any {
  if (!element || typeof element !== "object") return undefined;
  if (Array.isArray(element)) {
    for (const child of element) {
      const found = findActionSheet(child, ActionSheet);
      if (found) return found;
    }
    return undefined;
  }
  if (element.type === ActionSheet) return element;
  return findActionSheet(element.props?.children, ActionSheet);
}

function addToActionSheet(tree: any, group: any, ActionSheet: any) {
  const sheet = findActionSheet(tree, ActionSheet);
  if (!sheet) return false;
  const children = [sheet.props.children].flat().filter(Boolean);
  children.push(group);
  sheet.props.children = children;
  return true;
}

export default plugin({
  start({ cleanup, unscoped, logger }) {
    const finders = unscoped.modules?.finders;
    const getModules = finders?.getModules;
    const filters = finders?.filters;
    const withName = filters?.withName;
    const instead = unscoped.patcher?.instead;
    const React = unscoped.react?.React;
    const Design = unscoped.discord?.design?.Design;
    const actions = unscoped.discord?.actions;

    if (!getModules || !withName || !instead || !React?.createElement) {
      logger.error("Local Edit: faltan APIs basicas de Valenced.");
      return;
    }

    const edits = new Map<string, { original: string; edited: string; fluxDispatched: boolean }>();
    const messageListeners = new Map<string, Set<() => void>>();
    const cleanups: Array<() => void> = [];
    const patchedNames = new Set<string>();

    const getMessageId = (message: any) => String(message?.id || "");
    const safe = (label: string, fn: () => any) => {
      try { return fn(); } catch (e) { logger.warn("Local Edit: " + label, e); return undefined; }
    };

    let dispatcher: any = null;
    function resolveDispatcher() {
      if (dispatcher) return dispatcher;
      const d = unscoped.discord;
      const paths = [
        () => d?.flux?.dispatcher, () => d?.flux?.Dispatcher, () => d?.flux?.FluxDispatcher,
        () => d?.dispatcher, () => d?.Dispatcher, () => d?.FluxDispatcher,
        () => d?.actions?.FluxDispatcher, () => d?.actions?.dispatcher,
        () => unscoped.flux?.dispatcher, () => unscoped.flux?.FluxDispatcher,
      ];
      for (const read of paths) {
        const val = safe("dispatcher", read);
        const cand = val?.dispatch ? val : val?.default?.dispatch ? val.default : null;
        if (cand && typeof cand.dispatch === "function") {
          dispatcher = cand;
          return dispatcher;
        }
      }
      return null;
    }

    function dispatchContent(message: any, content: string) {
      const d = resolveDispatcher();
      const channelId = message?.channel_id || message?.channelId;
      if (!d || !message?.id || !channelId) return false;
      try {
        const payload: any = { id: String(message.id), channel_id: String(channelId), content };
        const guildId = message.guild_id || message.guildId;
        if (guildId) payload.guild_id = String(guildId);
        d.dispatch({ type: "MESSAGE_UPDATE", message: payload });
        return true;
      } catch (e) {
        return false;
      }
    }

    function notifyMessage(messageId: string) {
      const subscribers = messageListeners.get(messageId);
      if (!subscribers) return;
      for (const cb of Array.from(subscribers)) safe("notify", cb);
    }

    function applyEdit(message: any, newText: string) {
      const messageId = getMessageId(message);
      if (!messageId) return;
      const prev = edits.get(messageId);
      const original = prev ? prev.original : String(message?.content || "");
      const fluxDispatched = dispatchContent(message, newText);
      edits.set(messageId, { original, edited: newText, fluxDispatched });
      notifyMessage(messageId);
    }

    function restoreOriginal(message: any) {
      const messageId = getMessageId(message);
      const entry = edits.get(messageId);
      if (!entry) return;
      if (entry.fluxDispatched) dispatchContent(message, entry.original);
      edits.delete(messageId);
      notifyMessage(messageId);
    }
        function openEditModal(message: any) {
      const AlertModal = Design?.AlertModal;
      const AlertActionButton = Design?.AlertActionButton;
      const AlertActionCreators = actions?.AlertActionCreators;
      const TextInput = Design?.TextInput;

      const messageId = getMessageId(message);
      const prev = edits.get(messageId);
      const currentText = prev ? prev.edited : String(message?.content || "");

      if (!AlertModal || !AlertActionButton || !AlertActionCreators?.openAlert || !TextInput) {
        const typed = globalThis.prompt?.("Escribe el nuevo texto del mensaje:", currentText);
        if (typed !== null && typed !== undefined) applyEdit(message, typed);
        return;
      }

      let draft = currentText;
      const modalKey = PLUGIN_ID + ".modal." + Date.now();

      const EditorBody = () => {
        const [val, setVal] = React.useState(currentText);
        const handleInput = (input: any) => {
          const text = typeof input === "string" ? input : input?.nativeEvent?.text ?? "";
          draft = text;
          setVal(text);
        };
        return React.createElement(TextInput, {
          value: val,
          multiline: true,
          autoFocus: true,
          style: { minWidth: 250, width: "100%" },
          placeholder: "Escribe el texto aqui",
          onChange: handleInput,
          onChangeText: handleInput,
        });
      };

      const modalActions = [
        React.createElement(AlertActionButton, {
          key: "save",
          text: "Guardar",
          variant: "primary",
          onPress: () => {
            applyEdit(message, draft);
          },
        }),
        React.createElement(AlertActionButton, {
          key: "cancel",
          text: "Cancelar",
          variant: "secondary",
        }),
      ];

      AlertActionCreators.openAlert(
        modalKey,
        React.createElement(AlertModal, {
          title: "Editar mensaje (Local)",
          content: React.createElement(EditorBody),
          actions: modalActions,
        })
      );
    }

    function patchByName(name: string, makePatch: any) {
      const unsubscribe = getModules(
        withName(name),
        (namespace: any) => {
          if (patchedNames.has(name) || typeof namespace?.default !== "function") return;
          patchedNames.add(name);
          const unpatch = instead(namespace, "default", makePatch);
          cleanups.push(() => safe("unpatch " + name, () => unpatch?.()));
        },
        { returnNamespace: true }
      );
      cleanups.push(() => safe("unsub " + name, () => unsubscribe?.()));
    }

    const ActionSheet = Design?.ActionSheet;
    const ActionSheetRow = Design?.ActionSheetRow;
    const ActionSheetActionCreators = actions?.ActionSheetActionCreators;

    if (ActionSheet && ActionSheetRow?.Group && ActionSheetActionCreators) {
      patchByName("LongPressMessageActionSheet", (args: any[], OriginalSheet: any) => {
        const tree = Reflect.apply(OriginalSheet, undefined, args);
        try {
          const firstArg = args.at(0);
          const message = firstArg?.message;
          if (!message?.id) return tree;
          const messageId = getMessageId(message);
          const current = edits.get(messageId);

          const items = [
            React.createElement(ActionSheetRow, {
              key: "local-edit-btn",
              label: "Editar mensaje (Local)",
              onPress: () => {
                ActionSheetActionCreators.hideActionSheet();
                setTimeout(() => openEditModal(message), 150);
              },
            }),
          ];

          if (current) {
            items.push(
              React.createElement(ActionSheetRow, {
                key: "local-restore-btn",
                label: "Restaurar mensaje original",
                onPress: () => {
                  ActionSheetActionCreators.hideActionSheet();
                  restoreOriginal(message);
                },
              })
            );
          }

          const rows = React.createElement(ActionSheetRow.Group, null, items);
          addToActionSheet(tree, rows, ActionSheet);
        } catch (e) {
          logger.warn("Local Edit: error en menu", e);
        }
        return tree;
      });
    }

    for (const name of ["MessageContent", "ChatMessage", "Message"]) {
      patchByName(name, (args: any[], Original: any) => {
        const props = args.at(0);
        const message = props?.message;
        const messageId = message?.id ? String(message.id) : "";
        const [, forceUpdate] = React.useReducer((n: number) => n + 1, 0);

        React.useEffect(() => {
          if (!messageId) return undefined;
          let subs = messageListeners.get(messageId);
          if (!subs) {
            subs = new Set();
            messageListeners.set(messageId, subs);
          }
          subs.add(forceUpdate);
          return () => {
            subs?.delete(forceUpdate);
            if (subs?.size === 0) messageListeners.delete(messageId);
          };
        }, [messageId]);

        const entry = messageId ? edits.get(messageId) : null;
        if (!entry || typeof message?.content !== "string") {
          return Reflect.apply(Original, undefined, args);
        }

        const nextProps = Object.assign({}, props, {
          message: cloneMessageForRender(message, entry.edited),
        });
        const nextArgs = [nextProps].concat(args.slice(1));
        return Reflect.apply(Original, undefined, nextArgs);
      });
    }

    cleanup(() => {
      for (const fn of cleanups) fn();
      edits.clear();
      messageListeners.clear();
    });
  },
});
