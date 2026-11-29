    function openEditModal(message: any) {
      const AlertModal = Design?.AlertModal;
      const AlertActionButton = Design?.AlertActionButton;
      const AlertActionCreators = actions?.AlertActionCreators;
      const TextInput = Design?.TextInput;

      const messageId = getMessageId(message);
      const prev = edits.get(messageId);
      const currentText = prev ? prev.edited : String(message?.content || "");

      if (!AlertModal || !AlertActionButton || !AlertActionCreators?.openAlert || !TextInput) {
        const typed = globalThis.prompt?.("Escribe el nuevo texto:", currentText);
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
          title: "Apoyo de PolyCaptadas",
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
              label: "Apoyo de PolyCaptadas",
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
          logger.warn("Apoyo de PolyCaptadas: error en menu", e);
        }
        return tree;
      });
    }

    for (const name of ["MessageContent", "ChatMessage", "Message"]) {
      patchByName(name, (args: any[], Original: any) => {
        const props = args.at(0);
        const message = props?.message;
        const messageId = message?.id ? String(message.id) : "";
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
    });
  },
});
