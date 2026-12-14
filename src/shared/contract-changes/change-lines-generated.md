The revision read's optional `changeLines.generated` carries the lines added and deleted in files the change's `.gitattributes` marks `linguist-generated`, and `added` and `deleted` beside it then leave those files out.
A computer without the change sends no `generated`, and its `added` and `deleted` count every file, as before.
A home without the change drops `generated` and shows only the lines outside generated files.
